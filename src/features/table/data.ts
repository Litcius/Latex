/** Turning pasted or imported data into table cells, and cells into TSV. */
import {
  cellAt, type CellRange, escapeLatex, mergeCells, parseDelimited, tableFromHtml, tableFromMatrix, type TableModel,
} from '@litcius/latex-model';
import { ImportError, LIMITS, type Merge } from './xlsx';
import { t } from '../../i18n';

/** Our own clipboard flavour: the cells are already LaTeX and must not be escaped again. */
export const LATEX_TSV = 'application/x-litcius-tsv';

export function checkSize(matrix: readonly (readonly string[])[]): void {
  const columns = matrix.reduce((n, r) => Math.max(n, r.length), 0);
  if (matrix.length > LIMITS.rows || columns > LIMITS.columns || matrix.length * columns > LIMITS.cells) {
    throw new ImportError(t('Too much data for a LaTeX table (at most {rows} rows, {columns} columns and {cells} cells).', { rows: LIMITS.rows, columns: LIMITS.columns, cells: LIMITS.cells }));
  }
}

export function matrixTable(matrix: string[][], options: { headerRows: number; escape: boolean; merges?: Merge[] }): TableModel {
  checkSize(matrix);
  let model = tableFromMatrix(matrix, { headerRows: options.headerRows, escape: options.escape });
  for (const m of options.merges ?? []) model = mergeCells(model, m.r1, m.c1, m.r2, m.c2);
  return model;
}

/** Cells carried by a clipboard: HTML tables first, then tab separated text. */
export function clipboardTable(data: Pick<DataTransfer, 'getData'>): TableModel | null {
  const own = data.getData(LATEX_TSV);
  if (own) return matrixTable(parseDelimited(own, '\t'), { headerRows: 0, escape: false });
  const html = data.getData('text/html');
  if (html && /<table[\s>]/i.test(html)) {
    if (html.length > 2_000_000) throw new ImportError(t('The clipboard holds too much data.'));
    const model = tableFromHtml(html);
    if (model) {
      checkSize(model.rows.map((r) => r.cells.map(() => '')));
      return model;
    }
  }
  const text = data.getData('text/plain').replace(/(\r\n|\r|\n)$/, '');
  if (!text) return null;
  if (text.length > 1_000_000) throw new ImportError(t('The clipboard holds too much data.'));
  const matrix = /[\t\r\n]/.test(text) ? parseDelimited(text, '\t') : [[text]];
  // a single pasted value with TeX syntax in it is meant as LaTeX
  const latex = matrix.length === 1 && matrix[0]!.length === 1 && /[\\$]/.test(text);
  return matrixTable(matrix, { headerRows: 0, escape: !latex });
}

const NAMED: Record<string, string> = { textbackslash: '\\', textasciitilde: '~', textasciicircum: '^' };

/** The inverse of `escapeLatex`; other LaTeX is left as written. */
const unescapeLatex = (text: string) => text.replace(
  /\\(textbackslash|textasciitilde|textasciicircum)\{\}|\\([{}$&%#_\\])/g,
  (all, name: string | undefined, char: string | undefined) => (name ? NAMED[name]! : char === '\\' ? all : char!),
);

/** `plain` is for other programs: escaped characters are written as themselves. */
export function tsvOf(model: TableModel, range: CellRange, plain = false): string {
  const lines: string[] = [];
  for (let r = range.r1; r <= range.r2; r++) {
    const line: string[] = [];
    for (let c = range.c1; c <= range.c2; c++) {
      const owner = cellAt(model, r, c);
      const latex = owner.row === r && owner.column === c ? owner.cell.content.replace(/\s+/g, ' ') : '';
      const text = plain ? unescapeLatex(latex) : latex;
      line.push(/[\t"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
    }
    lines.push(line.join('\t'));
  }
  return lines.join('\n');
}

export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export { escapeLatex };
