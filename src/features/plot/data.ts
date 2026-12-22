/** Tabular data read from CSV/TSV. Values are only ever treated as numbers or escaped text. */
import { parseDelimited } from '@litcius/latex-model';

export interface Table {
  columns: string[];
  rows: string[][];
  delimiter: ',' | ';' | '\t';
  header: boolean;
}

export const MAX_ROWS = 20000;

export const numberOf = (value: string | undefined): number => {
  const v = value?.trim();
  return v ? Number(v) : NaN;
};

export function readTable(text: string): Table {
  const head = text.slice(0, text.indexOf('\n') >>> 0);
  const count = (c: string) => head.split(c).length - 1;
  const delimiter = count('\t') ? '\t' : count(';') > count(',') ? ';' : ',';
  const all = parseDelimited(text, delimiter)
    .filter((r) => r.some((c) => c.trim()) && !r[0]!.startsWith('#'))
    .slice(0, MAX_ROWS + 1);
  const first = all[0] ?? [];
  const header = first.some((c) => c.trim() && Number.isNaN(numberOf(c)));
  const width = Math.max(0, ...all.map((r) => r.length));
  const columns = Array.from({ length: width }, (_, i) => (header && first[i]?.trim()) || `column ${i + 1}`);
  return { columns, rows: header ? all.slice(1) : all, delimiter, header };
}

export const tableOfRows = (columns: string[], rows: string[][]): Table => ({ columns, rows, delimiter: ',', header: true });

export const columnValues = (table: Table, column: string): string[] => {
  const i = table.columns.indexOf(column);
  return i < 0 ? [] : table.rows.map((r) => r[i] ?? '');
};

export const numbers = (table: Table, column: string): number[] => columnValues(table, column).map(numberOf);

export const isNumeric = (table: Table, column: string): boolean => {
  const values = columnValues(table, column).filter((v) => v.trim());
  return values.length > 0 && values.every((v) => !Number.isNaN(numberOf(v)));
};

export interface Histogram { edges: number[]; counts: number[] }

export function histogram(values: number[], bins: number): Histogram {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { edges: [], counts: [] };
  const min = finite.reduce((a, b) => Math.min(a, b));
  const max = finite.reduce((a, b) => Math.max(a, b));
  const n = Math.max(1, Math.min(200, Math.round(bins) || 1));
  const width = (max - min || 1) / n;
  const edges = Array.from({ length: n + 1 }, (_, i) => Number((min + i * width).toPrecision(8)));
  const counts = new Array<number>(n).fill(0);
  for (const v of finite) counts[Math.min(n - 1, Math.floor((v - min) / width))]!++;
  return { edges, counts };
}
