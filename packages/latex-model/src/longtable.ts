/**
 * A longtable keeps its caption in a row and repeats its header through \endfirsthead and
 * \endhead. This view shows the caption and the header once, and writes both forms back.
 */
import type { TableModel, TableRow } from './types';
import { headerRowCount, emptyCell } from './tableOps';
import { renderCell } from './table';

export interface LongtableView {
  model: TableModel;
  caption: string | null;
  label: string | null;
  join: (model: TableModel, caption: string | null, label: string | null) => TableModel;
}

const CAPTION = /^\\caption(\[[^\]]*\])?\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}\s*(?:\\label\{([^{}]*)\})?$/;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const signature = (model: TableModel, row: TableRow) => row.cells.map((c) => renderCell(model, c, 0)).join('&');

export function splitLongtable(raw: TableModel): LongtableView {
  const model = clone(raw);
  let captionRow: TableRow | null = null;
  let match: RegExpExecArray | null = null;
  const first = model.rows[0];
  if (model.env === 'longtable' && first && model.rows.length > 1) {
    match = CAPTION.exec(first.cells[0]!.content);
    if (match && first.cells.slice(1).every((c) => !c.content)) captionRow = model.rows.shift()!;
  }
  // The second copy of the header, between \endfirsthead and \endhead.
  const firstHead = model.rows.findIndex((r) => r.rulesAbove.some((x) => x.kind === 'endfirsthead'));
  const head = model.rows.findIndex((r) => r.rulesAbove.some((x) => x.kind === 'endhead'));
  let repeated: TableRow[] = [];
  let firstRules: TableRow['rulesAbove'] = [];
  if (firstHead > 0 && head === firstHead * 2 && model.rows.slice(0, firstHead)
    .every((r, i) => signature(model, r) === signature(model, model.rows[firstHead + i]!))) {
    firstRules = model.rows[firstHead]!.rulesAbove;
    repeated = model.rows.splice(firstHead, head - firstHead);
  }
  const shortCaption = match?.[1] ?? '';
  const view: LongtableView = {
    model,
    caption: captionRow ? match![2]! : null,
    label: captionRow ? match![3] ?? null : null,
    join(edited, caption, label) {
      const next = clone(edited);
      if (next.env !== 'longtable') return next;
      const count = headerRowCount(next);
      const copyHeader = count > 0 && count < next.rows.length && (repeated.length > 0 || (!captionRow && caption !== null));
      if (copyHeader) {
        const headers = next.rows.slice(0, count);
        const copies = headers.map((row, i) => {
          const copy = clone(row);
          // keep the source positions of the copy that exists in the file
          copy.cells.forEach((cell, k) => {
            const src = repeated[i]?.cells[k]?.src;
            if (src) cell.src = src;
            else delete cell.src;
          });
          copy.rulesAbove = i === 0 && repeated.length ? clone(repeated[0]!.rulesAbove) : clone(row.rulesAbove);
          if (i === 0 && repeated[0]) copy.trailing = repeated[0].trailing;
          return copy;
        });
        const body = next.rows[count]!;
        if (repeated.length) copies[0]!.rulesAbove = clone(firstRules);
        else {
          copies[0]!.rulesAbove = [
            ...body.rulesAbove.filter((r) => r.kind !== 'endhead' && r.kind !== 'endfirsthead'),
            { kind: 'endfirsthead' }, ...clone(headers[0]!.rulesAbove),
          ];
        }
        if (!body.rulesAbove.some((r) => r.kind === 'endhead')) body.rulesAbove.push({ kind: 'endhead' });
        next.rows.splice(count, 0, ...copies);
      }
      if (caption !== null || label !== null) {
        const text = `${caption === null ? '' : `\\caption${shortCaption}{${caption}}`}${label === null ? '' : `\\label{${label}}`}`;
        const unchanged = captionRow && caption === view.caption && label === view.label;
        const row: TableRow = captionRow ? clone(captionRow) : {
          cells: next.columns.map((_, i) => ({ ...emptyCell(), implicit: i > 0 })),
          rulesAbove: [], leading: '', trailing: '', spacing: null, newline: '\\\\', terminated: true, color: null,
        };
        if (!unchanged) row.cells[0]!.content = text;
        row.cells = [row.cells[0]!, ...Array.from({ length: next.columns.length - 1 }, () => ({ ...emptyCell(), implicit: true }))];
        next.rows.unshift(row);
      }
      return next;
    },
  };
  return view;
}
