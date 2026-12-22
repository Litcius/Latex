/** The spreadsheet view: an ARIA grid over the table model. */
import { cellAt, type CellRange, type TableCell, type TableModel, type TableRule } from '@litcius/latex-model';
import { type ClipboardEvent, type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import { CellPreview } from './CellPreview';
import { LATEX_TSV, tsvOf } from './data';
import { clamp, columnName, type Point, rangeOf, type Selection } from './selection';
import { t } from '../../i18n';

export interface GridActions {
  select: (s: Selection) => void;
  /** returns why the content was refused */
  setContent: (r: number, c: number, content: string) => string | null;
  clear: (range: CellRange) => void;
  paste: (data: DataTransfer, at: Point) => void;
  move: (axis: 'row' | 'column', from: number, to: number) => void;
  undo: () => void;
  redo: () => void;
  style: (kind: 'bold' | 'italic') => void;
}

function alignOf(model: TableModel, cell: TableCell, column: number): 'left' | 'center' | 'right' {
  const spec = cell.multiSpec ?? model.columns[column]!.before + model.columns[column]!.type;
  if (/\\centering|^\|*c/.test(spec)) return 'center';
  if (/\\raggedleft|^\|*r/.test(spec)) return 'right';
  const type = model.columns[column]!.type;
  return cell.multiSpec === null && (type === 'c' || type === 'S') ? 'center' : type === 'r' && cell.multiSpec === null ? 'right' : 'left';
}

const ruleClass = (rules: TableRule[], column: number, span: number, side: 'top' | 'bottom') => {
  const found = rules.filter((r) => !r.kind.startsWith('end') && r.kind !== 'addlinespace'
    && (r.start === undefined || (r.start - 1 < column + span && r.end! > column)));
  if (!found.length) return '';
  return found.some((r) => r.kind === 'toprule' || r.kind === 'bottomrule') || found.length > 1 ? `rule-${side} rule-${side}-heavy` : `rule-${side}`;
};

const color = (name: string): string | undefined => {
  const m = /^([a-z]+)(?:!(\d+))?$/.exec(name);
  if (!m) return undefined;
  const base = m[1] === 'gray' || m[1] === 'lightgray' || m[1] === 'darkgray' ? 'gray' : m[1]!;
  return `color-mix(in srgb, ${base} ${m[2] ?? 100}%, transparent)`;
};

export function Grid({ model, selection, header, actions }: {
  model: TableModel;
  selection: Selection;
  header: number;
  actions: GridActions;
}) {
  const [editing, setEditing] = useState<{ r: number; c: number; value: string; error?: string } | null>(null);
  const table = useRef<HTMLTableElement>(null);
  const dragging = useRef<{ axis: 'row' | 'column'; from: number } | null>(null);
  const selecting = useRef(false);
  const range = rangeOf(model, selection);
  const focus = cellAt(model, clamp(model, selection.focus).r, clamp(model, selection.focus).c);
  const key = `${focus.row}:${focus.column}`;

  useEffect(() => {
    if (editing) return;
    const node = table.current;
    if (node?.contains(document.activeElement) || document.activeElement === document.body) {
      node?.querySelector<HTMLElement>(`[data-cell="${key}"]`)?.focus();
    }
  }, [key, editing, model]);

  useEffect(() => {
    const up = () => (selecting.current = false);
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  const go = (r: number, c: number, extend = false) => {
    const focusPoint = clamp(model, { r, c });
    actions.select({ anchor: extend ? selection.anchor : focusPoint, focus: focusPoint });
  };

  const edit = (value?: string) => setEditing({ r: focus.row, c: focus.column, value: value ?? focus.cell.content });

  const commit = (move?: [number, number]): boolean => {
    if (!editing) return true;
    const current = cellAt(model, editing.r, editing.c).cell.content;
    const error = editing.value === current ? null : actions.setContent(editing.r, editing.c, editing.value);
    if (error) {
      setEditing({ ...editing, error });
      return false;
    }
    setEditing(null);
    if (move) go(editing.r + move[0], editing.c + move[1]);
    requestAnimationFrame(() => table.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus());
    return true;
  };

  /** The position after (or before) the focused cell in reading order; null past the ends. */
  const step = (back: boolean): Point | null => {
    const columns = model.columns.length;
    let index = focus.row * columns + focus.column;
    for (;;) {
      index += back ? -1 : focus.cell.colspan;
      if (index < 0 || index >= model.rows.length * columns) return null;
      const p = { r: Math.floor(index / columns), c: index % columns };
      const owner = cellAt(model, p.r, p.c);
      if (owner.row === p.r && owner.column === p.c) return p;
      if (!back) index -= focus.cell.colspan - 1;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const point = clamp(model, selection.focus);
    const moves: Record<string, [number, number]> = {
      ArrowUp: [e.shiftKey ? point.r - 1 : focus.row - 1, point.c],
      ArrowDown: [e.shiftKey ? point.r + 1 : focus.row + focus.cell.rowspan, point.c],
      ArrowLeft: [point.r, e.shiftKey ? point.c - 1 : focus.column - 1],
      ArrowRight: [point.r, e.shiftKey ? point.c + 1 : focus.column + focus.cell.colspan],
      Home: [mod ? 0 : point.r, 0],
      End: [mod ? model.rows.length - 1 : point.r, model.columns.length - 1],
    };
    if (moves[e.key] && !e.altKey) go(moves[e.key]![0], moves[e.key]![1], e.shiftKey);
    else if (e.key === 'Tab') {
      const next = step(e.shiftKey);
      if (!next) return; // leave the grid
      go(next.r, next.c);
    } else if (e.key === 'Enter' || e.key === 'F2') edit();
    else if (e.key === 'Delete' || e.key === 'Backspace') actions.clear(range);
    else if (mod && e.key.toLowerCase() === 'z') (e.shiftKey ? actions.redo : actions.undo)();
    else if (mod && e.key.toLowerCase() === 'y') actions.redo();
    else if (mod && e.key.toLowerCase() === 'b') actions.style('bold');
    else if (mod && e.key.toLowerCase() === 'i') actions.style('italic');
    else if (mod && e.key.toLowerCase() === 'a') actions.select({ anchor: { r: 0, c: 0 }, focus: { r: model.rows.length - 1, c: model.columns.length - 1 } });
    else if (!mod && e.key.length === 1) edit(e.key);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onCopy = (e: ClipboardEvent, cut: boolean) => {
    if (editing) return;
    e.clipboardData.setData('text/plain', tsvOf(model, range, true));
    e.clipboardData.setData(LATEX_TSV, tsvOf(model, range));
    e.preventDefault();
    if (cut) actions.clear(range);
  };

  const headerProps = (axis: 'row' | 'column', index: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      dragging.current = { axis, from: index };
      e.dataTransfer.setData('text/plain', String(index));
    },
    onDragOver: (e: React.DragEvent) => dragging.current?.axis === axis && e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const from = dragging.current;
      dragging.current = null;
      if (from?.axis === axis && from.from !== index) actions.move(axis, from.from, index);
    },
    onClick: (e: MouseEvent) => {
      const last = axis === 'row' ? model.columns.length - 1 : model.rows.length - 1;
      const start = e.shiftKey ? (axis === 'row' ? selection.anchor.r : selection.anchor.c) : index;
      actions.select(axis === 'row'
        ? { anchor: { r: start, c: 0 }, focus: { r: index, c: last } }
        : { anchor: { r: 0, c: start }, focus: { r: last, c: index } });
    },
  });

  const lastRow = model.rows.length - 1;

  return (
    <div className="grid-scroll">
      <table
        ref={table} className="sheet" role="grid" aria-label={t('Table cells')} aria-multiselectable="true"
        aria-rowcount={model.rows.length + 1} aria-colcount={model.columns.length + 1}
        onKeyDown={onKeyDown} onCopy={(e) => onCopy(e, false)} onCut={(e) => onCopy(e, true)}
        onPaste={(e) => {
          if (editing) return;
          e.preventDefault();
          actions.paste(e.clipboardData, { r: range.r1, c: range.c1 });
        }}
      >
        <thead>
          <tr>
            <th className="corner">
              <button
                type="button" tabIndex={-1} aria-label={t('Select all cells')}
                onClick={() => actions.select({ anchor: { r: 0, c: 0 }, focus: { r: lastRow, c: model.columns.length - 1 } })}
              />
            </th>
            {model.columns.map((column, c) => (
              <th key={c} role="columnheader" scope="col" aria-selected={c >= range.c1 && c <= range.c2} {...headerProps('column', c)}>
                {columnName(c)} <span className="column-type">{column.type}{column.width ? ` ${column.width}` : ''}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row, r) => {
            let column = 0;
            return (
              <tr key={r}>
                <th role="rowheader" scope="row" aria-selected={r >= range.r1 && r <= range.r2} {...headerProps('row', r)}>{r + 1}</th>
                {row.cells.map((cell) => {
                  const c = column;
                  column += cell.colspan;
                  if (cell.covered) return null;
                  const end = r + cell.rowspan - 1;
                  const selected = r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
                  const isFocus = r === focus.row && c === focus.column;
                  const isEditing = editing?.r === r && editing.c === c;
                  const spec = cell.multiSpec;
                  const left = spec === null || c > 0 ? (c === 0 || spec === null) && model.vlines[c]! > 0 : spec.startsWith('|');
                  const right = spec === null ? model.vlines[column]! > 0 : spec.endsWith('|');
                  const background = cell.background ?? row.color;
                  const classes = [
                    ruleClass(row.rulesAbove, c, cell.colspan, 'top'),
                    end === lastRow ? ruleClass(model.bottomRules, c, cell.colspan, 'bottom') : '',
                    left ? 'rule-left' : '', right ? 'rule-right' : '',
                    r < header ? 'is-header' : '', isFocus ? 'is-focus' : '',
                  ].filter(Boolean).join(' ');
                  return (
                    <td
                      key={c} role="gridcell" data-cell={`${r}:${c}`} colSpan={cell.colspan} rowSpan={cell.rowspan}
                      aria-selected={selected} aria-label={`${columnName(c)}${r + 1}${cell.content ? `: ${cell.content}` : t(', empty')}`}
                      tabIndex={isFocus && !isEditing ? 0 : -1} data-autofocus={isFocus || undefined} className={classes}
                      style={{
                        textAlign: alignOf(model, cell, c), fontWeight: cell.bold ? 700 : undefined,
                        fontStyle: cell.italic ? 'italic' : undefined,
                        ...(background && { '--cell-color': color(background.color) }),
                      } as React.CSSProperties}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || isEditing) return;
                        e.preventDefault();
                        if (editing && !commit()) return;
                        selecting.current = true;
                        e.currentTarget.focus();
                        go(r, c, e.shiftKey);
                      }}
                      onMouseEnter={() => selecting.current && go(r, c, true)}
                      onDoubleClick={() => setEditing({ r, c, value: cell.content })}
                    >
                      {isEditing ? (
                        <>
                          <textarea
                            autoFocus aria-label={t('Content of {cell}', { cell: `${columnName(c)}${r + 1}` })} aria-invalid={!!editing.error}
                            rows={Math.max(1, editing.value.split('\n').length)} value={editing.value} spellCheck={false}
                            onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
                            onChange={(e) => setEditing({ ...editing, value: e.target.value, error: undefined })}
                            onBlur={() => void commit()}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditing(null);
                                requestAnimationFrame(() => table.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus());
                              } else if (e.key === 'Enter' && (e.altKey || e.shiftKey)) {
                                e.preventDefault();
                                const input = e.currentTarget;
                                const { selectionStart: a, selectionEnd: b } = input;
                                setEditing({ ...editing, value: `${editing.value.slice(0, a)} \\\\ ${editing.value.slice(b)}` });
                                requestAnimationFrame(() => input.setSelectionRange(a + 4, a + 4));
                              } else if (e.key === 'Enter') {
                                e.preventDefault();
                                commit([cell.rowspan, 0]);
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                commit([0, e.shiftKey ? -1 : cell.colspan]);
                              }
                            }}
                          />
                          {editing.error && <span className="field-error" role="alert">{editing.error}</span>}
                        </>
                      ) : <CellPreview source={cell.content} />}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
