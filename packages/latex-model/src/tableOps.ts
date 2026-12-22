/** Pure operations on the table grid. Each returns a new model and never touches the input. */
import type { Align, CellColor, ColumnSpec, TableCell, TableModel, TableRow, TableRule, TableEnv } from './types';
import { parse, walk } from './parser';

export class TableError extends Error {}

/** True when the last line of `s` ends inside a comment. */
export const endsInComment = (s: string): boolean => {
  const line = s.slice(Math.max(s.lastIndexOf('\n'), s.lastIndexOf('\r')) + 1);
  return /(?:^|[^\\])(?:\\\\)*%/.test(line);
};

export const emptyCell = (): TableCell => ({
  content: '', colspan: 1, rowspan: 1, covered: false, multiSpec: null, multirowWidth: '*', multirowPos: null,
  background: null, bold: false, italic: false, multiline: null, multilineAlign: null,
});

const emptyRow = (cells: TableCell[]): TableRow => ({
  cells, rulesAbove: [], leading: '', trailing: '', spacing: null, newline: '\\\\', terminated: true, color: null,
});

export function emptyTable(rows: number, columns: number, env: TableEnv = 'tabular'): TableModel {
  const ncols = Math.max(1, columns);
  const model: TableModel = {
    env,
    width: env === 'tabular*' || env === 'tabularx' ? '\\linewidth' : null,
    position: null,
    columns: Array.from({ length: ncols }, (): ColumnSpec => ({ type: env === 'tabularx' ? 'X' : 'l', before: '', after: '' })),
    vlines: new Array<number>(ncols + 1).fill(0),
    rows: Array.from({ length: Math.max(1, rows) }, () => emptyRow(Array.from({ length: ncols }, emptyCell))),
    bottomRules: [{ kind: 'bottomrule' }],
    bottomText: '',
    float: null,
  };
  model.rows[0]!.rulesAbove = [{ kind: 'toprule' }];
  return model;
}

const copy = <T>(value: T): T => (value === undefined || value === null ? value : (JSON.parse(JSON.stringify(value)) as T));
const clone = (model: TableModel): TableModel => copy(model);

const check = (value: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new TableError(`${what} ${value} is out of range`);
};

/** Index and starting column of the cell of `row` covering `column`. */
function locate(row: TableRow, column: number): { index: number; start: number; cell: TableCell } {
  let start = 0;
  for (let index = 0; index < row.cells.length; index++) {
    const cell = row.cells[index]!;
    if (column < start + cell.colspan) return { index, start, cell };
    start += cell.colspan;
  }
  throw new TableError(`no cell in column ${column}`);
}

export interface CellPosition { cell: TableCell; row: number; column: number }

/** The cell owning position (row, column): for merged regions, the top-left cell. */
export function cellAt(model: TableModel, row: number, column: number): CellPosition {
  check(row, 0, model.rows.length - 1, 'row');
  check(column, 0, model.columns.length - 1, 'column');
  const hit = locate(model.rows[row]!, column);
  if (hit.cell.covered) {
    for (let r = row - 1; r >= 0; r--) {
      const above = locate(model.rows[r]!, column);
      if (!above.cell.covered) {
        if (r + above.cell.rowspan > row) return { cell: above.cell, row: r, column: above.start };
        break;
      }
    }
  }
  return { cell: hit.cell, row, column: hit.start };
}

/** Every top-left cell with its position. */
function origins(model: TableModel): CellPosition[] {
  const out: CellPosition[] = [];
  model.rows.forEach((row, r) => {
    let column = 0;
    for (const cell of row.cells) {
      if (!cell.covered) out.push({ cell, row: r, column });
      column += cell.colspan;
    }
  });
  return out;
}

/** Problems that would make the grid invalid; empty for a consistent table. */
export function gridErrors(model: TableModel): string[] {
  const errors: string[] = [];
  const ncols = model.columns.length;
  if (!ncols || !model.rows.length) errors.push('empty table');
  if (model.vlines.length !== ncols + 1) errors.push('vlines length');
  const owner = model.rows.map(() => new Array<number>(ncols).fill(0));
  model.rows.forEach((row, r) => {
    const total = row.cells.reduce((n, c) => n + c.colspan, 0);
    if (total !== ncols) errors.push(`row ${r} spans ${total} of ${ncols} columns`);
  });
  if (errors.length) return errors;
  for (const { cell, row, column } of origins(model)) {
    if (cell.rowspan < 1 || row + cell.rowspan > model.rows.length) errors.push(`rowspan at ${row},${column}`);
    for (let r = row + 1; r < Math.min(model.rows.length, row + cell.rowspan); r++) {
      for (let c = column; c < column + cell.colspan;) {
        const below = locate(model.rows[r]!, c);
        if (!below.cell.covered || below.start !== c || below.start + below.cell.colspan > column + cell.colspan) {
          errors.push(`cell at ${r},${c} is not covered`);
          break;
        }
        owner[r]![below.start] = 1;
        c += below.cell.colspan;
      }
    }
  }
  model.rows.forEach((row, r) => {
    let column = 0;
    for (const cell of row.cells) {
      if (cell.covered && !owner[r]![column]) errors.push(`orphan covered cell at ${r},${column}`);
      if (cell.covered && cell.rowspan !== 1) errors.push(`covered cell with rowspan at ${r},${column}`);
      column += cell.colspan;
    }
  });
  for (const rule of [...model.rows.flatMap((r) => r.rulesAbove), ...model.bottomRules]) {
    if (rule.start !== undefined && (rule.start < 1 || rule.end! > ncols || rule.start > rule.end!)) {
      errors.push(`rule range ${rule.start}-${rule.end}`);
    }
  }
  return errors;
}

/** Gives every merged cell an explicit column spec, as it will have once written out. */
export function seal(model: TableModel): TableModel {
  for (const row of model.rows) {
    let column = 0;
    for (const cell of row.cells) {
      if (cell.colspan > 1 && cell.multiSpec === null) {
        cell.multiSpec = `${'|'.repeat(column === 0 ? model.vlines[0]! : 0)}c${'|'.repeat(model.vlines[column + cell.colspan]!)}`;
      }
      column += cell.colspan;
    }
  }
  return model;
}

/* ---------- rows ---------- */

const coveredCell = (colspan: number, multiSpec: string | null): TableCell => ({
  ...emptyCell(), covered: true, colspan, multiSpec,
});

export function insertRow(model: TableModel, at: number): TableModel {
  check(at, 0, model.rows.length, 'row');
  const next = clone(model);
  const cells: TableCell[] = [];
  for (let c = 0; c < next.columns.length;) {
    const above = at > 0 && at < next.rows.length ? cellAt(next, at - 1, c) : null;
    if (above && above.row + above.cell.rowspan > at) {
      above.cell.rowspan++;
      cells.push(coveredCell(above.cell.colspan, above.cell.colspan > 1 ? above.cell.multiSpec : null));
      c += above.cell.colspan;
    } else {
      cells.push(emptyCell());
      c++;
    }
  }
  const row = emptyRow(cells);
  const old = next.rows[at];
  if (old) {
    row.rulesAbove = old.rulesAbove;
    old.rulesAbove = [];
  } else next.rows[at - 1]!.terminated = true;
  next.rows.splice(at, 0, row);
  return seal(next);
}

const isMarker = (r: TableRule) => r.kind.startsWith('end');

export function deleteRow(model: TableModel, at: number): TableModel {
  check(at, 0, model.rows.length - 1, 'row');
  if (model.rows.length === 1) throw new TableError('a table needs at least one row');
  const next = clone(model);
  const row = next.rows[at]!;
  for (let c = 0; c < next.columns.length;) {
    const owner = cellAt(next, at, c);
    if (owner.row < at) owner.cell.rowspan--;
    else if (owner.cell.rowspan > 1) {
      const below = next.rows[at + 1]!;
      const first = locate(below, owner.column).index;
      let count = 0;
      for (let w = 0; w < owner.cell.colspan; w += below.cells[first + count]!.colspan, count++);
      below.cells.splice(first, count, { ...owner.cell, rowspan: owner.cell.rowspan - 1 });
    }
    c = owner.column + owner.cell.colspan;
  }
  next.rows.splice(at, 1);
  const follower = next.rows[at];
  if (follower) {
    const markers = follower.rulesAbove.filter(isMarker);
    if (row.rulesAbove.length && (at === 0 || !follower.rulesAbove.length)) {
      follower.rulesAbove = [...row.rulesAbove, ...markers.filter((m) => !row.rulesAbove.some((x) => x.kind === m.kind))];
    }
    follower.leading = [row.leading, row.trailing, follower.leading].filter(Boolean).join('\n');
  } else {
    if (!next.bottomRules.length) next.bottomRules = row.rulesAbove;
    next.bottomText = [row.leading, row.trailing, next.bottomText].filter(Boolean).join('\n');
  }
  return next;
}

/** Moves a row. Rules stay where they are; rows joined by a multirow must stay together. */
export function moveRow(model: TableModel, from: number, to: number): TableModel {
  check(from, 0, model.rows.length - 1, 'row');
  check(to, 0, model.rows.length - 1, 'row');
  const next = clone(model);
  const order = next.rows.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  const position: number[] = [];
  order.forEach((old, i) => (position[old] = i));
  for (const { cell, row } of origins(next)) {
    for (let k = 1; k < cell.rowspan; k++) {
      if (position[row + k] !== position[row]! + k) throw new TableError('merged cells block this move');
    }
  }
  const positional = next.rows.map((r) => ({ rulesAbove: r.rulesAbove, terminated: r.terminated }));
  next.rows = order.map((old, i) => ({ ...next.rows[old]!, ...positional[i]! }));
  return next;
}

/* ---------- columns ---------- */

const ruleRanges = (model: TableModel, change: (rule: TableRule) => TableRule[]) => {
  const apply = (rules: TableRule[]) => rules.flatMap((r) => (r.start === undefined ? [r] : change(r)));
  for (const row of model.rows) row.rulesAbove = apply(row.rulesAbove);
  model.bottomRules = apply(model.bottomRules);
};

export function insertColumn(model: TableModel, at: number, spec?: ColumnSpec): TableModel {
  const n = model.columns.length;
  check(at, 0, n, 'column');
  const next = clone(model);
  const neighbour = model.columns[at === 0 ? 0 : at - 1]!;
  const column: ColumnSpec = spec ? { ...spec } : {
    type: neighbour.type === 'c' || neighbour.type === 'r' || neighbour.type === 'X' ? neighbour.type : 'l',
    before: '', after: '',
  };
  // Which rows continue a multirow whose region strictly contains the new column.
  const inside = model.rows.map((_, r) => {
    if (at === 0 || at === n) return false;
    const owner = cellAt(model, r, at);
    return owner.row < r && owner.column < at;
  });
  next.columns.splice(at, 0, column);
  if (at === 0) next.vlines.splice(1, 0, n > 1 ? model.vlines[1]! : 0);
  else if (at === n) next.vlines.splice(n, 0, n > 1 ? model.vlines[n - 1]! : 0);
  else next.vlines.splice(at, 0, model.vlines[at]!);
  next.rows.forEach((row, r) => {
    let start = 0;
    let index = 0;
    while (index < row.cells.length && start + row.cells[index]!.colspan <= at) start += row.cells[index++]!.colspan;
    const cell = row.cells[index];
    if (cell && start < at) cell.colspan++;
    else row.cells.splice(index, 0, { ...emptyCell(), covered: inside[r]! });
  });
  ruleRanges(next, (r) => [{ ...r, start: r.start! > at ? r.start! + 1 : r.start!, end: r.end! > at ? r.end! + 1 : r.end! }]);
  return seal(next);
}

export function deleteColumn(model: TableModel, at: number): TableModel {
  const n = model.columns.length;
  check(at, 0, n - 1, 'column');
  if (n === 1) throw new TableError('a table needs at least one column');
  const next = clone(model);
  next.columns.splice(at, 1);
  next.vlines.splice(at === n - 1 ? at : at + 1, 1);
  for (const row of next.rows) {
    const { index, cell } = locate(row, at);
    if (cell.colspan > 1) cell.colspan--;
    else row.cells.splice(index, 1);
  }
  ruleRanges(next, (r) => {
    const start = r.start! > at + 1 ? r.start! - 1 : r.start!;
    const end = r.end! >= at + 1 ? r.end! - 1 : r.end!;
    return end >= start ? [{ ...r, start, end }] : [];
  });
  return next;
}

export function moveColumn(model: TableModel, from: number, to: number): TableModel {
  const n = model.columns.length;
  check(from, 0, n - 1, 'column');
  check(to, 0, n - 1, 'column');
  const next = clone(model);
  const order = next.columns.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  const position: number[] = [];
  order.forEach((old, i) => (position[old] = i));
  next.columns = order.map((old) => next.columns[old]!);
  for (const row of next.rows) {
    let start = 0;
    const placed = row.cells.map((cell) => {
      for (let k = 1; k < cell.colspan; k++) {
        if (position[start + k] !== position[start]! + k) throw new TableError('merged cells block this move');
      }
      const at = position[start]!;
      start += cell.colspan;
      return { at, cell };
    });
    row.cells = placed.sort((a, b) => a.at - b.at).map((p) => p.cell);
  }
  ruleRanges(next, (r) => {
    const columns: number[] = [];
    for (let c = r.start!; c <= r.end!; c++) columns.push(position[c - 1]! + 1);
    columns.sort((a, b) => a - b);
    const runs: TableRule[] = [];
    for (const c of columns) {
      const last = runs[runs.length - 1];
      if (last && last.end === c - 1) last.end = c;
      else runs.push({ ...r, start: c, end: c });
    }
    return runs;
  });
  return next;
}

/* ---------- merge and split ---------- */

export function mergeCells(model: TableModel, r1: number, c1: number, r2: number, c2: number): TableModel {
  for (const [r, c] of [[r1, c1], [r2, c2]] as const) cellAt(model, r, c);
  const next = clone(model);
  let top = Math.min(r1, r2);
  let bottom = Math.max(r1, r2);
  let left = Math.min(c1, c2);
  let right = Math.max(c1, c2);
  const all = origins(next);
  for (let grew = true; grew;) {
    grew = false;
    for (const { cell, row, column } of all) {
      const rowEnd = row + cell.rowspan - 1;
      const colEnd = column + cell.colspan - 1;
      if (rowEnd < top || row > bottom || colEnd < left || column > right) continue;
      if (row < top || rowEnd > bottom || column < left || colEnd > right) {
        top = Math.min(top, row);
        bottom = Math.max(bottom, rowEnd);
        left = Math.min(left, column);
        right = Math.max(right, colEnd);
        grew = true;
      }
    }
  }
  const inside = all.filter((p) => p.row >= top && p.row <= bottom && p.column >= left && p.column <= right);
  const first = inside[0]!.cell;
  const filled = inside.map((p) => p.cell).filter((c) => c.content.trim() !== '');
  const multiline = filled.some((c) => c.multiline) ? 'makecell' : null;
  const width = right - left + 1;
  const style = filled[0] ?? first;
  /** a comment must not swallow what follows it */
  const closed = (text: string) => (endsInComment(text) ? `${text}\n` : text);
  const merged: TableCell = {
    ...style,
    content: filled.map((c, i) => {
      let text = c.content;
      if (c.italic && !style.italic) text = `\\textit{${closed(text)}}`;
      if (c.bold && !style.bold) text = `\\textbf{${closed(text)}}`;
      return i < filled.length - 1 ? closed(text) : text;
    }).join(multiline ? ' \\\\ ' : ' '),
    colspan: width,
    rowspan: bottom - top + 1,
    covered: false,
    multiline: multiline ?? style.multiline,
    multiSpec: width > 1 ? first.multiSpec : null,
    background: first.background,
  };
  delete merged.implicit;
  for (let r = top; r <= bottom; r++) {
    const row = next.rows[r]!;
    const from = locate(row, left).index;
    const to = locate(row, right).index;
    row.cells.splice(from, to - from + 1, r === top ? merged : coveredCell(width, null));
    if (r > top && merged.rowspan > 1) row.rulesAbove = interrupt(row.rulesAbove, left, right, next.columns.length);
  }
  return seal(next);
}

/** Rewrites rules so none of them crosses columns left..right. */
function interrupt(rules: TableRule[], left: number, right: number, ncols: number): TableRule[] {
  return rules.flatMap((rule) => {
    let kind = rule.kind;
    const start = rule.start ?? 1;
    const end = rule.end ?? ncols;
    if (kind === 'hline') kind = 'cline';
    else if (kind === 'midrule') kind = 'cmidrule';
    else if (kind !== 'cline' && kind !== 'cmidrule') return [rule];
    if (end < left + 1 || start > right + 1) return [rule];
    const out: TableRule[] = [];
    if (start <= left) out.push({ kind, start, end: left });
    if (end >= right + 2) out.push({ kind, start: right + 2, end });
    return out;
  });
}

export function splitCell(model: TableModel, row: number, column: number): TableModel {
  const next = clone(model);
  const owner = cellAt(next, row, column);
  const { colspan, rowspan } = owner.cell;
  if (colspan === 1 && rowspan === 1) return next;
  for (let r = owner.row; r < owner.row + rowspan; r++) {
    const cells = next.rows[r]!.cells;
    const from = locate(next.rows[r]!, owner.column).index;
    const to = locate(next.rows[r]!, owner.column + colspan - 1).index;
    const singles = Array.from({ length: colspan }, emptyCell);
    if (r === owner.row) singles[0] = { ...owner.cell, colspan: 1, rowspan: 1, multiSpec: null };
    cells.splice(from, to - from + 1, ...singles);
  }
  return next;
}

/* ---------- cell and table attributes ---------- */

export interface CellPatch {
  content?: string;
  bold?: boolean;
  italic?: boolean;
  background?: CellColor | null;
  multiline?: TableCell['multiline'];
  multilineAlign?: string | null;
}

/** Finds constructs that would break the grid; `breaks` reports top level line breaks. */
function inspect(content: string): { problem: string | null; breaks: boolean } {
  const tree = parse(content);
  let breaks = false;
  let problem: string | null = null;
  walk(tree.root, (node) => {
    if (node.type === 'error' || ((node.type === 'math' || node.type === 'environment') && !node.closed)) {
      problem ??= 'unbalanced braces, math or environment';
    }
  });
  for (const node of tree.root.children!) {
    if (node.type === 'text' && content.slice(node.from, node.to) === '&') problem = 'unescaped & in cell';
    if (node.type === 'command' && (node.name === '\\' || node.name === 'tabularnewline')) breaks = true;
  }
  return { problem, breaks };
}

export function setCell(model: TableModel, row: number, column: number, patch: CellPatch): TableModel {
  const next = clone(model);
  const { cell } = cellAt(next, row, column);
  Object.assign(cell, copy(patch));
  if (patch.content !== undefined) {
    cell.content = patch.content.trim();
    const { problem, breaks } = inspect(cell.content);
    if (problem) throw new TableError(problem);
    if (breaks && !cell.multiline) cell.multiline = 'makecell';
  }
  return next;
}

export type BorderChange =
  | { type: 'horizontal'; at: number; rules: TableRule[] }
  | { type: 'vertical'; at: number; count: number };

/** Sets the rules above row `at` (or below the last row), or the vertical rules before column `at`. */
export function setBorder(model: TableModel, change: BorderChange): TableModel {
  const next = clone(model);
  if (change.type === 'vertical') {
    check(change.at, 0, next.columns.length, 'border');
    check(change.count, 0, 3, 'rule count');
    next.vlines[change.at] = change.count;
    return next;
  }
  check(change.at, 0, next.rows.length, 'border');
  const rules = copy(change.rules);
  for (const r of rules) {
    if (r.kind === 'cline' || r.kind === 'cmidrule') {
      check(r.start!, 1, next.columns.length, 'rule start');
      check(r.end!, r.start!, next.columns.length, 'rule end');
    }
  }
  if (change.at === next.rows.length) {
    next.bottomRules = rules;
    if (rules.length) next.rows[change.at - 1]!.terminated = true;
  } else next.rows[change.at]!.rulesAbove = rules;
  return next;
}

const ALIGN_PREFIX: Record<Align, string> = {
  l: '>{\\raggedright\\arraybackslash}', c: '>{\\centering\\arraybackslash}', r: '>{\\raggedleft\\arraybackslash}',
};
const ALIGN_PATTERN = />\{\\(?:centering|raggedright|raggedleft)\\arraybackslash\}/g;

export function setAlign(model: TableModel, target: { column: number } | { row: number; column: number }, align: Align | null): TableModel {
  const next = clone(model);
  if ('row' in target) {
    const { cell, column } = cellAt(next, target.row, target.column);
    if (align === null) {
      cell.multiSpec = cell.colspan > 1 ? '|'.repeat(column === 0 ? next.vlines[0]! : 0) + 'c' + '|'.repeat(next.vlines[column + cell.colspan]!) : null;
      return next;
    }
    const current = cell.multiSpec ?? '|'.repeat(column === 0 ? next.vlines[0]! : 0) + 'l' + '|'.repeat(next.vlines[column + cell.colspan]!);
    cell.multiSpec = `${/^\|*/.exec(current)![0]}${align}${/\|*$/.exec(current)![0]}`;
    return next;
  }
  check(target.column, 0, next.columns.length - 1, 'column');
  const col = next.columns[target.column]!;
  if (col.type === 'l' || col.type === 'c' || col.type === 'r') col.type = align ?? 'l';
  else if (col.type !== 'S') col.before = col.before.replace(ALIGN_PATTERN, '') + (align ? ALIGN_PREFIX[align] : '');
  return next;
}

export function setBackground(model: TableModel, target: { row: number; column?: number }, color: CellColor | null): TableModel {
  const next = clone(model);
  check(target.row, 0, next.rows.length - 1, 'row');
  if (target.column === undefined) next.rows[target.row]!.color = color && { ...color };
  else cellAt(next, target.row, target.column).cell.background = color && { ...color };
  return next;
}

/** Gives a column a fixed width (turning it into a p column), or removes the width. */
export function setColumnWidth(model: TableModel, column: number, width: string | null): TableModel {
  check(column, 0, model.columns.length - 1, 'column');
  const next = clone(model);
  const col = next.columns[column]!;
  if (width !== null) {
    if (col.type === 'p' || col.type === 'm' || col.type === 'b') col.width = width;
    else {
      if (col.type === 'c' || col.type === 'r') col.before += ALIGN_PREFIX[col.type];
      col.type = 'p';
      col.width = width;
      delete col.options;
    }
  } else if (col.type === 'p' || col.type === 'm' || col.type === 'b') {
    col.type = /\\centering/.test(col.before) ? 'c' : /\\raggedleft/.test(col.before) ? 'r' : 'l';
    col.before = col.before.replace(ALIGN_PATTERN, '');
    delete col.width;
  }
  return next;
}

export function isBooktabs(model: TableModel): boolean {
  return [...model.rows.flatMap((r) => r.rulesAbove), ...model.bottomRules]
    .some((r) => r.kind === 'toprule' || r.kind === 'midrule' || r.kind === 'bottomrule' || r.kind === 'cmidrule');
}

export function setBooktabs(model: TableModel, on: boolean): TableModel {
  const next = clone(model);
  const convert = (rules: TableRule[], place: 'top' | 'middle' | 'bottom'): TableRule[] => rules.flatMap((r) => {
    if (on) {
      if (r.kind === 'hline') return [{ kind: place === 'top' ? 'toprule' : place === 'bottom' ? 'bottomrule' : 'midrule' }];
      if (r.kind === 'cline') return [{ ...r, kind: 'cmidrule' }];
      return [r];
    }
    if (r.kind === 'toprule' || r.kind === 'midrule' || r.kind === 'bottomrule') return [{ kind: 'hline' }];
    if (r.kind === 'cmidrule') return [{ kind: 'cline', start: r.start!, end: r.end! }];
    return r.kind === 'addlinespace' ? [] : [r];
  });
  next.rows.forEach((row, i) => (row.rulesAbove = convert(row.rulesAbove, i === 0 ? 'top' : 'middle')));
  next.bottomRules = convert(next.bottomRules, 'bottom');
  return next;
}

const has = (row: TableRow, ...kinds: TableRule['kind'][]) => row.rulesAbove.some((r) => kinds.includes(r.kind));

export function headerRowCount(model: TableModel): number {
  const after = (...kinds: TableRule['kind'][]) => model.rows.findIndex((row, i) => i > 0 && has(row, ...kinds));
  if (model.env === 'longtable') {
    const marker = after('endhead', 'endfirsthead');
    if (marker > 0) return marker;
  }
  const mid = after('midrule');
  if (mid > 0) return mid;
  return Math.max(0, after('hline'));
}

/** Makes the first `count` rows the header: a rule below them, repeated on each page for longtable. */
export function setHeaderRows(model: TableModel, count: number): TableModel {
  check(count, 0, model.rows.length - 1, 'header rows');
  const next = clone(model);
  const booktabs = isBooktabs(model) || !model.rows.some((r) => has(r, 'hline'));
  const separator: TableRule['kind'] = booktabs ? 'midrule' : 'hline';
  const fullGrid = !booktabs && model.rows.length > 1 && model.rows.every((r) => has(r, 'hline'));
  const old = headerRowCount(model);
  for (const row of next.rows) row.rulesAbove = row.rulesAbove.filter((r) => r.kind !== 'endhead' && r.kind !== 'endfirsthead');
  if (old > 0 && !fullGrid) next.rows[old]!.rulesAbove = next.rows[old]!.rulesAbove.filter((r) => r.kind !== separator);
  if (count > 0) {
    const row = next.rows[count]!;
    if (!has(row, separator)) row.rulesAbove.unshift({ kind: separator });
    if (next.env === 'longtable') row.rulesAbove.push({ kind: 'endhead' });
  }
  return next;
}
