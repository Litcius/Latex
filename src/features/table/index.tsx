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
import { t, tMessage, msg, type MessageKey } from '../../i18n';

export default function TableBuilder({ request }: { request: BuilderRequest }) {
  const base = useMemo(() => load(request), [request]);
  if ('reason' in base) return <Unsupported request={request} title={t('Table builder')} reason={base.reason} />;
  return <Builder request={request} base={base} />;
}

const COLORS = ['gray!20', 'red!15', 'blue!15', 'green!15', 'yellow!30', 'orange!20'];
const ENVS: TableEnv[] = ['tabular', 'tabular*', 'tabularx', 'longtable'];
const SIDE_NAMES = { top: msg('Top'), bottom: msg('Bottom'), left: msg('Left'), right: msg('Right'), all: msg('All') };
const TYPES: { type: ColumnType; label: MessageKey }[] = [
  { type: 'l', label: msg('l (left)') }, { type: 'c', label: msg('c (centre)') }, { type: 'r', label: msg('r (right)') },
  { type: 'p', label: msg('p (paragraph)') }, { type: 'm', label: msg('m (middle)') }, { type: 'b', label: msg('b (bottom)') },
  { type: 'X', label: msg('X (stretch)') }, { type: 'S', label: msg('S (decimal)') },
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
      {target === 'cell' ? t('Cell colour') : t('Row colour')}
      <select value={current} onChange={(e) => background(target, e.target.value)}>
        <option value="">{t('None')}</option>
        {[...new Set([...COLORS, ...(current ? [current] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    </label>
  );
  const focusCell = cellAt(model, range.r1, range.c1).cell;
  const merged = focusCell.colspan > 1 || focusCell.rowspan > 1;
  const single = range.r1 === range.r2 && range.c1 === range.c2;

  return (
    <BuilderShell
      request={request} title={request.object ? t('Edit table') : t('Insert table')} output={result.output} source={result.source}
      problem={notice ?? result.problem} dirty={history.at > 0}
    >
      <div className="tool-row" role="toolbar" aria-label={t('Table editing')}>
        <span className="tool-group">
          {button(t('Undo'), t('Undo (Ctrl+Z)'), undo, { disabled: history.at === 0 })}
          {button(t('Redo'), t('Redo (Ctrl+Y)'), redo, { disabled: history.at === history.list.length - 1 })}
        </span>
        <span className="tool-group" role="group" aria-label={t('Rows')}>
          <span className="hint">{t('Row')}</span>
          {button(t('+ above'), t('Insert row above'), () => void change((m) => insertRow(m, range.r1)))}
          {button(t('+ below'), t('Insert row below'), () => void change((m) => insertRow(m, range.r2 + 1)))}
          {button(t('Delete'), t('Delete selected rows'), () => void change((m) => {
            let next = m;
            for (let r = range.r2; r >= range.r1; r--) next = deleteRow(next, r);
            return next;
          }), { disabled: range.r2 - range.r1 + 1 >= model.rows.length })}
          {button(t('Move ↑'), t('Move row up'), () => move('row', range.r1, range.r1 - 1), { disabled: range.r1 === 0 })}
          {button(t('Move ↓'), t('Move row down'), () => move('row', range.r1, range.r1 + 1), { disabled: range.r1 === model.rows.length - 1 })}
        </span>
        <span className="tool-group" role="group" aria-label={t('Columns')}>
          <span className="hint">{t('Column')}</span>
          {button(t('+ left'), t('Insert column left'), () => void change((m) => insertColumn(m, range.c1)))}
          {button(t('+ right'), t('Insert column right'), () => void change((m) => insertColumn(m, range.c2 + 1)))}
          {button(t('Delete'), t('Delete selected columns'), () => void change((m) => {
            let next = m;
            for (let c = range.c2; c >= range.c1; c--) next = deleteColumn(next, c);
            return next;
          }), { disabled: range.c2 - range.c1 + 1 >= model.columns.length })}
          {button(t('Move ←'), t('Move column left'), () => move('column', range.c1, range.c1 - 1), { disabled: range.c1 === 0 })}
          {button(t('Move →'), t('Move column right'), () => move('column', range.c1, range.c1 + 1), { disabled: range.c1 === model.columns.length - 1 })}
        </span>
        <span className="tool-group">
          {button(t('Merge'), t('Merge selected cells'), () => void change((m) => mergeCells(m, range.r1, range.c1, range.r2, range.c2)), { disabled: single || merged && range.r2 === range.r1 + focusCell.rowspan - 1 && range.c2 === range.c1 + focusCell.colspan - 1 })}
          {button(t('Split'), t('Split merged cell'), () => void change((m) => splitCell(m, range.r1, range.c1)), { disabled: !merged })}
        </span>
      </div>
      <div className="tool-row" role="toolbar" aria-label={t('Cell formatting')}>
        <span className="tool-group" role="group" aria-label={t('Alignment')}>
          <span className="hint">{t('Align')}</span>
          {button(t('Left'), t('Align left'), () => align('l'))}
          {button(t('Centre'), t('Align centre'), () => align('c'))}
          {button(t('Right'), t('Align right'), () => align('r'))}
        </span>
        <span className="tool-group">
          {button('B', t('Bold (Ctrl+B)'), () => style('bold'), { pressed: allStyled('bold') })}
          {button('I', t('Italic (Ctrl+I)'), () => style('italic'), { pressed: allStyled('italic') })}
        </span>
        <span className="tool-group">
          {colorSelect('cell', focusCell.background?.color ?? '')}
          {colorSelect('row', model.rows[range.r1]!.color?.color ?? '')}
        </span>
        <span className="tool-group" role="group" aria-label={t('Borders')}>
          <span className="hint">{t('Borders')}</span>
          {(['top', 'bottom', 'left', 'right', 'all'] as const).map((side) => (
            <Button
              key={side} aria-label={t('Border {side}', { side: tMessage(side) })} aria-pressed={hasBorders(model, range, side)} onClick={() => border(side)}
              title={side === 'left' || side === 'right' ? t('Vertical rules run the full height of the table') : t('Toggle {side} border', { side: tMessage(side) })}
            >
              {t(SIDE_NAMES[side])}
            </Button>
          ))}
          {button(t('None'), t('None (remove borders)'), () => border('none'))}
        </span>
        <label className="check">
          <input type="checkbox" checked={isBooktabs(model)} onChange={(e) => change((m) => setBooktabs(m, e.target.checked))} />
          {t('booktabs')}
        </label>
        <Button onClick={() => setImporting(true)}>{t('Import data…')}</Button>
      </div>

      <div className="props">
        <label className="field">
          <span>{t('Environment')}</span>
          <select value={model.env} onChange={(e) => commit(withEnvironment(draft, e.target.value as TableEnv))}>
            {ENVS.map((env) => <option key={env} value={env}>{env}</option>)}
          </select>
        </label>
        {model.width !== null && (
          <label className="field">
            <span>{t('Table width')}</span>
            <input value={model.width} size={12} onChange={(e) => change((m) => ({ ...m, width: e.target.value }), 'width')} />
          </label>
        )}
        <label className="field">
          <span>{t('Column {name} type', { name: columnName(range.c1) })}</span>
          <select
            value={column.type}
            onChange={(e) => change((m) => {
              let next = m;
              for (let c = range.c1; c <= range.c2; c++) next = setColumnType(next, c, e.target.value as ColumnType);
              return next;
            })}
          >
            {TYPES.map((c) => <option key={c.type} value={c.type}>{t(c.label)}</option>)}
          </select>
        </label>
        {column.width !== undefined && (
          <label className="field">
            <span>{t('Column width')}</span>
            <input
              value={column.width} size={8}
              onChange={(e) => change((m) => ({ ...m, columns: m.columns.map((c, i) => (i === range.c1 ? { ...c, width: e.target.value } : c)) }), `colwidth${range.c1}`)}
            />
          </label>
        )}
        <label className="field">
          <span>{t('Header rows')}</span>
          <input
            type="number" min={0} max={model.rows.length - 1} value={header}
            onChange={(e) => change((m) => setHeaderRows(m, Math.max(0, Math.min(Number(e.target.value), m.rows.length - 1))))}
          />
        </label>
        {!longtable && (
          <label className="check">
            <input type="checkbox" checked={!!float} onChange={(e) => change((m) => ({ ...m, float: e.target.checked ? emptyFloat() : null }))} />
            {t('Floating table with caption')}
          </label>
        )}
      </div>
      {(float || longtable) && (
        <div className="props">
          <label className="field field-wide">
            <span>{t('Caption')}</span>
            <input value={caption ?? ''} onChange={(e) => setMeta('caption', e.target.value)} />
          </label>
          <label className="field">
            <span>{t('Label')}</span>
            <input value={label ?? ''} placeholder="tab:name" size={16} spellCheck={false} onChange={(e) => setMeta('label', e.target.value)} />
          </label>
          {float && (
            <>
              <label className="field">
                <span>{t('Placement')}</span>
                <input
                  value={float.placement ?? ''} size={6} title={t('h here, t top, b bottom, p own page, H exactly here. LaTeX decides the final position.')}
                  onChange={(e) => setFloat({ placement: e.target.value.replace(/[^htbpH!]/g, '') || null }, 'placement')}
                />
              </label>
              <label className="field">
                <span>{t('Caption position')}</span>
                <select value={float.captionPosition} onChange={(e) => setFloat({ captionPosition: e.target.value as 'top' | 'bottom' })}>
                  <option value="top">{t('Above')}</option>
                  <option value="bottom">{t('Below')}</option>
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
        {t('Enter or F2 edits a cell (LaTeX, with $math$); Alt+Enter adds a line break. Shift+arrows select a range. Paste from a spreadsheet directly into the grid. Drag row numbers or column letters to reorder.')}
      </p>
    </BuilderShell>
  );
}
