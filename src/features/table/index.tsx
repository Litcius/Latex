import {
  cellAt, deleteColumn, hasBorders, headerRowCount, insertColumn, insertRow, isBooktabs, mergeCells, moveColumn, moveRow,
  pasteCells, setAlign, setBackground, setBooktabs, setBorders, setCell, setColumnType, setHeaderRows, splitCell,
  type Align, type BorderSide, type CellRange, type ColumnType, type TableEnv, type TableModel, deleteRow,
} from '@litcius/latex-model';
import { useMemo, useState } from 'react';
import type { BuilderRequest } from '../../state/builder';
import { BuilderShell, Unsupported } from '../../ui/BuilderShell';
import { Button } from '../../ui/controls';
import { clipboardTable } from './data';
import { Grid, type GridActions } from './Grid';
import { ImportPanel } from './ImportPanel';
import { type Base, build, captionOf, type Draft, emptyFloat, isBlank, labelOf, load, withEnvironment } from './model';
import { at, columnName, rangeOf, type Selection } from './selection';
import './table.css';

export default function TableBuilder({ request }: { request: BuilderRequest }) {
  const base = useMemo(() => load(request), [request]);
  if ('reason' in base) return <Unsupported request={request} title="Table builder" reason={base.reason} />;
  return <Builder request={request} base={base} />;
}

const COLORS = ['gray!20', 'red!15', 'blue!15', 'green!15', 'yellow!30', 'orange!20'];
const ENVS: TableEnv[] = ['tabular', 'tabular*', 'tabularx', 'longtable'];
const TYPES: { type: ColumnType; label: string }[] = [
  { type: 'l', label: 'l (left)' }, { type: 'c', label: 'c (centre)' }, { type: 'r', label: 'r (right)' },
  { type: 'p', label: 'p (paragraph)' }, { type: 'm', label: 'm (middle)' }, { type: 'b', label: 'b (bottom)' },
  { type: 'X', label: 'X (stretch)' }, { type: 'S', label: 'S (decimal)' },
];

function Builder({ request, base }: { request: BuilderRequest; base: Base }) {
  const [history, setHistory] = useState<{ list: Draft[]; at: number; key: string }>({ list: [base.draft], at: 0, key: '' });
  const [selection, setSelection] = useState<Selection>(at(0, 0));
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const draft = history.list[history.at]!;
  const { model } = draft;
  const range = rangeOf(model, selection);
  const result = useMemo(() => build(request, base, draft), [request, base, draft]);

  /** Records a new state; consecutive changes with the same key form one undo step. */
  const commit = (next: Draft, key = '') => {
    setNotice(null);
    setHistory((h) => {
      const keep = key && key === h.key ? h.at : h.at + 1;
      return { list: [...h.list.slice(0, keep).slice(-99), next], at: Math.min(keep, 99), key };
    });
  };
  const change = (op: (m: TableModel) => TableModel, key = ''): string | null => {
    try {
      commit({ ...draft, model: op(model) }, key);
      return null;
    } catch (e) {
      setNotice((e as Error).message);
      return (e as Error).message;
    }
  };
  const undo = () => setHistory((h) => ({ ...h, at: Math.max(0, h.at - 1), key: '' }));
  const redo = () => setHistory((h) => ({ ...h, at: Math.min(h.list.length - 1, h.at + 1), key: '' }));

  const cells = (m: TableModel, r: CellRange) => {
    const out: { row: number; column: number }[] = [];
    for (let row = r.r1; row <= r.r2; row++) {
      for (let column = r.c1; column <= r.c2; column++) {
        const owner = cellAt(m, row, column);
        if (owner.row === row && owner.column === column) out.push({ row, column });
      }
    }
    return out;
  };
  const eachCell = (op: (m: TableModel, row: number, column: number) => TableModel) =>
    change((m) => cells(m, range).reduce((acc, p) => op(acc, p.row, p.column), m));
  const allStyled = (kind: 'bold' | 'italic') => cells(model, range).every((p) => cellAt(model, p.row, p.column).cell[kind]);
  const style = (kind: 'bold' | 'italic') => {
    const on = !allStyled(kind);
    eachCell((m, r, c) => setCell(m, r, c, { [kind]: on }));
  };

  const wholeColumns = range.r1 === 0 && range.r2 === model.rows.length - 1;
  const align = (value: Align) => {
    if (wholeColumns) {
      change((m) => {
        let next = m;
        for (let c = range.c1; c <= range.c2; c++) next = setAlign(next, { column: c }, value);
        return next;
      });
    } else eachCell((m, r, c) => setAlign(m, { row: r, column: c }, value));
  };

  const paste = (block: TableModel, target: { r: number; c: number }) => {
    change((m) => {
      // Into an untouched table the whole structure is taken over, rules and alignment included.
      if (target.r === 0 && target.c === 0 && isBlank(m)) {
        const env = m.env;
        const next = { ...block, float: m.float };
        return env === 'tabular' ? next : withEnvironment({ ...draft, model: next }, env).model;
      }
      return pasteCells(m, target.r, target.c, block);
    });
    setSelection({ anchor: target, focus: { r: target.r + block.rows.length - 1, c: target.c + block.columns.length - 1 } });
  };

  const move = (axis: 'row' | 'column', from: number, to: number) => {
    const error = change((m) => (axis === 'row' ? moveRow(m, from, to) : moveColumn(m, from, to)));
    if (!error) setSelection(axis === 'row' ? at(to, range.c1) : at(range.r1, to));
  };

  const actions: GridActions = {
    select: setSelection,
    setContent: (r, c, content) => change((m) => setCell(m, r, c, { content: content.replace(/\s*\n\s*/g, ' ') })),
    clear: (r) => void change((m) => cells(m, r).reduce((acc, p) => setCell(acc, p.row, p.column, { content: '' }), m)),
    paste: (data, target) => {
      try {
        const block = clipboardTable(data);
        if (block) paste(block, target);
      } catch (e) {
        setNotice((e as Error).message);
      }
    },
    move,
    undo,
    redo,
    style,
  };

  const column = model.columns[range.c1]!;
  const header = headerRowCount(model);
  const longtable = model.env === 'longtable';
  const float = model.float;
  const caption = captionOf(draft);
  const label = labelOf(draft);
  const setMeta = (kind: 'caption' | 'label', value: string) => {
    if (longtable) commit({ ...draft, [kind === 'caption' ? 'ltCaption' : 'ltLabel']: value || null }, kind);
    else change((m) => ({ ...m, float: { ...(m.float ?? emptyFloat()), [kind]: value || null } }), kind);
  };
  const setFloat = (patch: Partial<NonNullable<TableModel['float']>>, key = '') =>
    change((m) => ({ ...m, float: { ...m.float!, ...patch } }), key);
  const border = (side: BorderSide) => change((m) => setBorders(m, range, side));
  const background = (target: 'cell' | 'row', value: string) => {
    const color = value ? { color: value } : null;
    if (target === 'cell') eachCell((m, r, c) => setBackground(m, { row: r, column: c }, color));
    else {
      change((m) => {
        let next = m;
        for (let r = range.r1; r <= range.r2; r++) next = setBackground(next, { row: r }, color);
        return next;
      });
    }
  };

  const button = (text: string, label_: string, run: () => void, extra: { disabled?: boolean; pressed?: boolean } = {}) => (
    <Button aria-label={label_} title={label_} disabled={extra.disabled} aria-pressed={extra.pressed} onClick={run}>{text}</Button>
  );
  const colorSelect = (target: 'cell' | 'row', current: string) => (
    <label>
      {target === 'cell' ? 'Cell colour' : 'Row colour'}
      <select value={current} onChange={(e) => background(target, e.target.value)}>
        <option value="">None</option>
        {[...new Set([...COLORS, ...(current ? [current] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    </label>
  );
  const focusCell = cellAt(model, range.r1, range.c1).cell;
  const merged = focusCell.colspan > 1 || focusCell.rowspan > 1;
  const single = range.r1 === range.r2 && range.c1 === range.c2;

  return (
    <BuilderShell
      request={request} title={request.object ? 'Edit table' : 'Insert table'} output={result.output} source={result.source}
      problem={notice ?? result.problem} dirty={history.at > 0}
    >
      <div className="tool-row" role="toolbar" aria-label="Table editing">
        <span className="tool-group">
          {button('Undo', 'Undo (Ctrl+Z)', undo, { disabled: history.at === 0 })}
          {button('Redo', 'Redo (Ctrl+Y)', redo, { disabled: history.at === history.list.length - 1 })}
        </span>
        <span className="tool-group" role="group" aria-label="Rows">
          <span className="hint">Row</span>
          {button('+ above', 'Insert row above', () => void change((m) => insertRow(m, range.r1)))}
          {button('+ below', 'Insert row below', () => void change((m) => insertRow(m, range.r2 + 1)))}
          {button('Delete', 'Delete selected rows', () => void change((m) => {
            let next = m;
            for (let r = range.r2; r >= range.r1; r--) next = deleteRow(next, r);
            return next;
          }), { disabled: range.r2 - range.r1 + 1 >= model.rows.length })}
          {button('Move ↑', 'Move row up', () => move('row', range.r1, range.r1 - 1), { disabled: range.r1 === 0 })}
          {button('Move ↓', 'Move row down', () => move('row', range.r1, range.r1 + 1), { disabled: range.r1 === model.rows.length - 1 })}
        </span>
        <span className="tool-group" role="group" aria-label="Columns">
          <span className="hint">Column</span>
          {button('+ left', 'Insert column left', () => void change((m) => insertColumn(m, range.c1)))}
          {button('+ right', 'Insert column right', () => void change((m) => insertColumn(m, range.c2 + 1)))}
          {button('Delete', 'Delete selected columns', () => void change((m) => {
            let next = m;
            for (let c = range.c2; c >= range.c1; c--) next = deleteColumn(next, c);
            return next;
          }), { disabled: range.c2 - range.c1 + 1 >= model.columns.length })}
          {button('Move ←', 'Move column left', () => move('column', range.c1, range.c1 - 1), { disabled: range.c1 === 0 })}
          {button('Move →', 'Move column right', () => move('column', range.c1, range.c1 + 1), { disabled: range.c1 === model.columns.length - 1 })}
        </span>
        <span className="tool-group">
          {button('Merge', 'Merge selected cells', () => void change((m) => mergeCells(m, range.r1, range.c1, range.r2, range.c2)), { disabled: single || merged && range.r2 === range.r1 + focusCell.rowspan - 1 && range.c2 === range.c1 + focusCell.colspan - 1 })}
          {button('Split', 'Split merged cell', () => void change((m) => splitCell(m, range.r1, range.c1)), { disabled: !merged })}
        </span>
      </div>
      <div className="tool-row" role="toolbar" aria-label="Cell formatting">
        <span className="tool-group" role="group" aria-label="Alignment">
          <span className="hint">Align</span>
          {button('Left', 'Align left', () => align('l'))}
          {button('Centre', 'Align centre', () => align('c'))}
          {button('Right', 'Align right', () => align('r'))}
        </span>
        <span className="tool-group">
          {button('B', 'Bold (Ctrl+B)', () => style('bold'), { pressed: allStyled('bold') })}
          {button('I', 'Italic (Ctrl+I)', () => style('italic'), { pressed: allStyled('italic') })}
        </span>
        <span className="tool-group">
          {colorSelect('cell', focusCell.background?.color ?? '')}
          {colorSelect('row', model.rows[range.r1]!.color?.color ?? '')}
        </span>
        <span className="tool-group" role="group" aria-label="Borders">
          <span className="hint">Borders</span>
          {(['top', 'bottom', 'left', 'right', 'all'] as const).map((side) => (
            <Button
              key={side} aria-label={`Border ${side}`} aria-pressed={hasBorders(model, range, side)} onClick={() => border(side)}
              title={side === 'left' || side === 'right' ? 'Vertical rules run the full height of the table' : `Toggle ${side} border`}
            >
              {side[0]!.toUpperCase() + side.slice(1)}
            </Button>
          ))}
          {button('None', 'Remove borders', () => border('none'))}
        </span>
        <label className="check">
          <input type="checkbox" checked={isBooktabs(model)} onChange={(e) => change((m) => setBooktabs(m, e.target.checked))} />
          booktabs
        </label>
        <Button onClick={() => setImporting(true)}>Import data…</Button>
      </div>

      <div className="props">
        <label className="field">
          <span>Environment</span>
          <select value={model.env} onChange={(e) => commit(withEnvironment(draft, e.target.value as TableEnv))}>
            {ENVS.map((env) => <option key={env} value={env}>{env}</option>)}
          </select>
        </label>
        {model.width !== null && (
          <label className="field">
            <span>Table width</span>
            <input value={model.width} size={12} onChange={(e) => change((m) => ({ ...m, width: e.target.value }), 'width')} />
          </label>
        )}
        <label className="field">
          <span>Column {columnName(range.c1)} type</span>
          <select
            value={column.type}
            onChange={(e) => change((m) => {
              let next = m;
              for (let c = range.c1; c <= range.c2; c++) next = setColumnType(next, c, e.target.value as ColumnType);
              return next;
            })}
          >
            {TYPES.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
          </select>
        </label>
        {column.width !== undefined && (
          <label className="field">
            <span>Column width</span>
            <input
              value={column.width} size={8}
              onChange={(e) => change((m) => ({ ...m, columns: m.columns.map((c, i) => (i === range.c1 ? { ...c, width: e.target.value } : c)) }), `colwidth${range.c1}`)}
            />
          </label>
        )}
        <label className="field">
          <span>Header rows</span>
          <input
            type="number" min={0} max={model.rows.length - 1} value={header}
            onChange={(e) => change((m) => setHeaderRows(m, Math.max(0, Math.min(Number(e.target.value), m.rows.length - 1))))}
          />
        </label>
        {!longtable && (
          <label className="check">
            <input type="checkbox" checked={!!float} onChange={(e) => change((m) => ({ ...m, float: e.target.checked ? emptyFloat() : null }))} />
            Floating table with caption
          </label>
        )}
      </div>
      {(float || longtable) && (
        <div className="props">
          <label className="field field-wide">
            <span>Caption</span>
            <input value={caption ?? ''} onChange={(e) => setMeta('caption', e.target.value)} />
          </label>
          <label className="field">
            <span>Label</span>
            <input value={label ?? ''} placeholder="tab:name" size={16} spellCheck={false} onChange={(e) => setMeta('label', e.target.value)} />
          </label>
          {float && (
            <>
              <label className="field">
                <span>Placement</span>
                <input
                  value={float.placement ?? ''} size={6} title="h here, t top, b bottom, p own page, H exactly here. LaTeX decides the final position."
                  onChange={(e) => setFloat({ placement: e.target.value.replace(/[^htbpH!]/g, '') || null }, 'placement')}
                />
              </label>
              <label className="field">
                <span>Caption position</span>
                <select value={float.captionPosition} onChange={(e) => setFloat({ captionPosition: e.target.value as 'top' | 'bottom' })}>
                  <option value="top">Above</option>
                  <option value="bottom">Below</option>
                </select>
              </label>
            </>
          )}
        </div>
      )}
      {importing && (
        <ImportPanel
          onClose={() => setImporting(false)}
          onReplace={(table) => {
            change((m) => {
              const next = { ...table, float: m.float };
              return m.env === 'tabular' ? next : withEnvironment({ ...draft, model: next }, m.env).model;
            });
            setSelection(at(0, 0));
            setImporting(false);
          }}
          onInsert={(table) => {
            paste(table, { r: range.r1, c: range.c1 });
            setImporting(false);
          }}
        />
      )}
      <Grid model={model} selection={selection} header={header} actions={actions} />
      <p className="hint">
        Enter or F2 edits a cell (LaTeX, with $math$); Alt+Enter adds a line break. Shift+arrows select a range. Paste from a
        spreadsheet directly into the grid. Drag row numbers or column letters to reorder.
      </p>
    </BuilderShell>
  );
}
