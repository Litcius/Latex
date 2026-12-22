/** Selection-level table operations used by the table builder. */
import type { ColumnType, TableEnv, TableModel, TableRule } from './types';
import { cellAt, deleteRow, emptyCell, insertColumn, insertRow, isBooktabs, mergeCells, splitCell } from './tableOps';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export interface CellRange { r1: number; c1: number; r2: number; c2: number }
export type BorderSide = 'top' | 'bottom' | 'left' | 'right' | 'all' | 'none';

const NUMERIC = /^\s*(?:\{.*\}|[-+]?[\d.,\s]+(?:[eE][-+]?\d+)?(?:\s*(?:\+-|\\pm)\s*[\d.,]+)?)\s*$/s;

export function setColumnType(model: TableModel, column: number, type: ColumnType): TableModel {
  let next = clone(model);
  const col = next.columns[column]!;
  const sized = (t: ColumnType) => t === 'p' || t === 'm' || t === 'b';
  col.type = type;
  if (sized(type)) col.width ??= '3cm';
  else delete col.width;
  if (type !== 'S') delete col.options;
  if (!sized(type) && type !== 'X') {
    col.before = col.before.replace(/>\{\\(?:centering|raggedright|raggedleft)\\arraybackslash\}/g, '');
  }
  if (type === 'X' && next.env !== 'tabularx') next = setEnvironment(next, 'tabularx');
  if (type === 'S') {
    // siunitx reads S cells as numbers: protect anything else with braces
    next.rows.forEach((_, r) => {
      const { cell, column: start } = cellAt(next, r, column);
      if (start === column && cell.colspan === 1 && cell.content && !NUMERIC.test(cell.content)) cell.content = `{${cell.content}}`;
    });
  }
  return next;
}

export function setEnvironment(model: TableModel, env: TableEnv): TableModel {
  const next = clone(model);
  if (env === next.env) return next;
  const wide = env === 'tabular*' || env === 'tabularx';
  next.width = wide ? next.width ?? '\\linewidth' : null;
  if (env !== 'tabularx') {
    for (const col of next.columns) if (col.type === 'X') col.type = 'l';
  } else if (!next.columns.some((c) => c.type === 'X')) {
    const last = next.columns[next.columns.length - 1]!;
    last.type = 'X';
    delete last.width;
    delete last.options;
  }
  if (env === 'longtable') next.position = null;
  else for (const row of next.rows) row.rulesAbove = row.rulesAbove.filter((r) => !r.kind.startsWith('end'));
  next.env = env;
  return next;
}

/* ---------- borders ---------- */

const FULL = new Set(['hline', 'toprule', 'midrule', 'bottomrule', 'cline', 'cmidrule']);
const rulesAt = (model: TableModel, at: number) => (at === model.rows.length ? model.bottomRules : model.rows[at]!.rulesAbove);

/** Columns (0-based) already ruled above row `at`. */
function ruled(model: TableModel, at: number): boolean[] {
  const out = new Array<boolean>(model.columns.length).fill(false);
  for (const r of rulesAt(model, at)) {
    if (!FULL.has(r.kind)) continue;
    for (let c = (r.start ?? 1) - 1; c < (r.end ?? model.columns.length); c++) out[c] = true;
  }
  return out;
}

function ruleRows(model: TableModel, at: number, columns: boolean[], booktabs: boolean): void {
  // rules that already cover exactly these columns are left as written
  if (ruled(model, at).every((on, c) => on === columns[c])) return;
  const keep = rulesAt(model, at).filter((r) => !FULL.has(r.kind));
  const rules: TableRule[] = [];
  if (columns.every(Boolean)) {
    const kind = !booktabs ? 'hline' : at === 0 ? 'toprule' : at === model.rows.length ? 'bottomrule' : 'midrule';
    rules.push({ kind });
  } else {
    for (let c = 0; c < columns.length; c++) {
      if (!columns[c]) continue;
      let end = c;
      while (columns[end + 1]) end++;
      rules.push({ kind: booktabs ? 'cmidrule' : 'cline', start: c + 1, end: end + 1 });
      c = end;
    }
  }
  const next = [...rules, ...keep];
  if (at === model.rows.length) {
    model.bottomRules = next;
    if (next.length) model.rows[at - 1]!.terminated = true;
  } else model.rows[at]!.rulesAbove = next;
}

const horizontal = (range: CellRange, side: BorderSide): number[] => {
  if (side === 'top') return [range.r1];
  if (side === 'bottom') return [range.r2 + 1];
  if (side === 'left' || side === 'right') return [];
  return Array.from({ length: range.r2 - range.r1 + 2 }, (_, i) => range.r1 + i);
};
const vertical = (range: CellRange, side: BorderSide): number[] => {
  if (side === 'left') return [range.c1];
  if (side === 'right') return [range.c2 + 1];
  if (side === 'top' || side === 'bottom') return [];
  return Array.from({ length: range.c2 - range.c1 + 2 }, (_, i) => range.c1 + i);
};

export function hasBorders(model: TableModel, range: CellRange, side: Exclude<BorderSide, 'none'>): boolean {
  return horizontal(range, side).every((at) => ruled(model, at).slice(range.c1, range.c2 + 1).every(Boolean))
    && vertical(range, side).every((at) => model.vlines[at]! > 0);
}

/**
 * Draws (or erases) borders around a selection. A side that is already there is removed.
 * Vertical rules belong to the column boundary, so they run the full height of the table.
 */
export function setBorders(model: TableModel, range: CellRange, side: BorderSide): TableModel {
  const next = clone(model);
  const on = side !== 'none' && !hasBorders(model, range, side);
  const booktabs = isBooktabs(model) || !model.rows.some((r) => r.rulesAbove.some((x) => x.kind === 'hline' || x.kind === 'cline'));
  // Left and right rules in an otherwise booktabs table stay booktabs; boxes use \hline.
  const useBooktabs = booktabs && side !== 'all';
  for (const at of horizontal(range, side === 'none' ? 'all' : side)) {
    const columns = ruled(next, at);
    for (let c = range.c1; c <= range.c2; c++) columns[c] = on;
    ruleRows(next, at, columns, useBooktabs);
  }
  for (const at of vertical(range, side === 'none' ? 'all' : side)) next.vlines[at] = on ? Math.max(1, next.vlines[at]!) : 0;
  // merged cells carry their own vertical rules
  next.rows.forEach((row) => {
    let column = 0;
    for (const cell of row.cells) {
      if (cell.multiSpec !== null) {
        const letters = cell.multiSpec.replace(/^\|+|\|+$/g, '');
        const left = column === 0 ? next.vlines[0]! : 0;
        if (vertical(range, side === 'none' ? 'all' : side).some((at) => at === column + cell.colspan || (column === 0 && at === 0))) {
          cell.multiSpec = '|'.repeat(left) + letters + '|'.repeat(next.vlines[column + cell.colspan]!);
        }
      }
      column += cell.colspan;
    }
  });
  return next;
}

/* ---------- paste ---------- */

/** Writes the cells of `block`, merges included, with its top-left corner at (row, column). */
export function pasteCells(model: TableModel, row: number, column: number, block: TableModel): TableModel {
  let next = clone(model);
  const height = block.rows.length;
  const width = block.columns.length;
  while (next.rows.length < row + height) next = insertRow(next, next.rows.length);
  while (next.columns.length < column + width) next = insertColumn(next, next.columns.length);
  for (let r = row; r < row + height; r++) {
    for (let c = column; c < column + width; c++) next = splitCell(next, r, c);
  }
  block.rows.forEach((source, r) => {
    let c = 0;
    for (const cell of source.cells) {
      if (!cell.covered) {
        const target = cellAt(next, row + r, column + c).cell;
        const { colspan, rowspan, multiSpec: _spec, covered: _covered, src: _src, implicit: _implicit, ...content } = cell;
        Object.assign(target, emptyCell(), content, { src: target.src });
        delete target.implicit;
        if (colspan > 1 || rowspan > 1) next = mergeCells(next, row + r, column + c, row + r + rowspan - 1, column + c + colspan - 1);
      }
      c += cell.colspan;
    }
  });
  return next;
}

/** Deletes rows r1..r2, keeping at least one. */
export function deleteRows(model: TableModel, r1: number, r2: number): TableModel {
  let next = model;
  for (let r = r2; r >= r1 && next.rows.length > 1; r--) next = deleteRow(next, r);
  return next;
}
