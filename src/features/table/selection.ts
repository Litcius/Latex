import { cellAt, type CellRange, type TableModel } from '@litcius/latex-model';

export interface Point { r: number; c: number }
export interface Selection { anchor: Point; focus: Point }

export const at = (r: number, c: number): Selection => ({ anchor: { r, c }, focus: { r, c } });

export function clamp(model: TableModel, p: Point): Point {
  return { r: Math.max(0, Math.min(p.r, model.rows.length - 1)), c: Math.max(0, Math.min(p.c, model.columns.length - 1)) };
}

/** The selected rectangle, grown until it cuts no merged cell. */
export function rangeOf(model: TableModel, selection: Selection): CellRange {
  const a = clamp(model, selection.anchor);
  const b = clamp(model, selection.focus);
  const range = { r1: Math.min(a.r, b.r), r2: Math.max(a.r, b.r), c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c) };
  for (let grew = true; grew;) {
    grew = false;
    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        const { cell, row, column } = cellAt(model, r, c);
        const next = {
          r1: Math.min(range.r1, row), r2: Math.max(range.r2, row + cell.rowspan - 1),
          c1: Math.min(range.c1, column), c2: Math.max(range.c2, column + cell.colspan - 1),
        };
        if (next.r1 !== range.r1 || next.r2 !== range.r2 || next.c1 !== range.c1 || next.c2 !== range.c2) {
          Object.assign(range, next);
          grew = true;
        }
      }
    }
  }
  return range;
}

export const columnName = (i: number): string =>
  (i >= 26 ? columnName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
