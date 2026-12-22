/**
 * A small reader for the cell values and merged ranges of .xlsx files. The file is untrusted:
 * only the parts needed are inflated, with size limits, and XML with a DOCTYPE is refused.
 */
import { strFromU8, unzipSync } from 'fflate';
import { t } from '../../i18n';

export const LIMITS = { file: 5 * 1024 * 1024, part: 20 * 1024 * 1024, total: 40 * 1024 * 1024, rows: 2000, columns: 100, cells: 5000 };

export class ImportError extends Error {}

export interface Merge { r1: number; c1: number; r2: number; c2: number }
export interface Sheet { name: string; rows: string[][]; merges: Merge[] }
export interface Workbook { sheets: string[]; read: (index: number) => Sheet }

const WANTED = /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/;

function parts(data: Uint8Array): Record<string, Uint8Array> {
  if (data.length > LIMITS.file) throw new ImportError(t('The file is larger than 5 MB.'));
  let total = 0;
  try {
    return unzipSync(data, {
      filter: (file) => {
        if (!WANTED.test(file.name)) return false;
        total += file.originalSize;
        if (file.originalSize > LIMITS.part || total > LIMITS.total) throw new ImportError(t('The workbook is too large when unpacked.'));
        return true;
      },
    });
  } catch (e) {
    throw e instanceof ImportError ? e : new ImportError(t('This is not a readable .xlsx workbook.'));
  }
}

function xml(files: Record<string, Uint8Array>, name: string): Document | null {
  const bytes = files[name];
  if (!bytes) return null;
  const text = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new ImportError(t('The workbook contains a document type declaration, which is not allowed.'));
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new ImportError(t('The workbook part {name} is not valid XML.', { name }));
  return doc;
}

const all = (node: Document | Element, name: string): Element[] => [...node.getElementsByTagNameNS('*', name)];

/** "B3" -> [row 2, column 1] */
function reference(ref: string): [number, number] | null {
  const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref);
  if (!m) return null;
  let column = 0;
  for (const c of m[1]!) column = column * 26 + c.charCodeAt(0) - 64;
  return [Number(m[2]) - 1, column - 1];
}

type Format = 'date' | 'percent' | null;

function formats(styles: Document | null): Format[] {
  if (!styles) return [];
  const custom = new Map(all(styles, 'numFmt').map((n) => [n.getAttribute('numFmtId'), n.getAttribute('formatCode') ?? '']));
  const table = all(styles, 'cellXfs')[0];
  return (table ? all(table, 'xf') : []).map((xf) => {
    const id = xf.getAttribute('numFmtId') ?? '0';
    const code = custom.get(id)?.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    const n = Number(id);
    if ((n >= 14 && n <= 22) || (code && /[ymdh]/i.test(code))) return 'date';
    if (n === 9 || n === 10 || code?.includes('%')) return 'percent';
    return null;
  });
}

const tidy = (n: number) => String(Number(n.toPrecision(15)));

function display(value: string, format: Format, date1904: boolean): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (format === 'percent') return `${tidy(n * 100)}%`;
  if (format === 'date' && n >= 0 && n < 2958466) {
    const date = new Date(Math.round((n + (date1904 ? 1462 : 0) - 25569) * 86400000));
    const iso = date.toISOString();
    if (n < 1) return iso.slice(11, 16);
    return Number.isInteger(n) ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  }
  return tidy(n);
}

export function openWorkbook(data: Uint8Array): Workbook {
  const files = parts(data);
  const workbook = xml(files, 'xl/workbook.xml');
  if (!workbook) throw new ImportError(t('This is not a readable .xlsx workbook.'));
  const relations = xml(files, 'xl/_rels/workbook.xml.rels');
  const targets = new Map(relations ? all(relations, 'Relationship').map((r) => {
    const target = r.getAttribute('Target') ?? '';
    return [r.getAttribute('Id'), target.startsWith('/') ? target.slice(1) : `xl/${target}`];
  }) : []);
  const sheets = all(workbook, 'sheet').map((s, i) => ({
    name: s.getAttribute('name') ?? `Sheet ${i + 1}`,
    part: targets.get(s.getAttribute('r:id') ?? s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'))
      ?? `xl/worksheets/sheet${i + 1}.xml`,
  }));
  if (!sheets.length) throw new ImportError(t('The workbook has no sheets.'));
  const shared = xml(files, 'xl/sharedStrings.xml');
  // rich text is split into runs; phonetic guides (rPh) are not part of the value
  const textOf = (node: Element) => all(node, 't').filter((t) => t.parentElement?.localName !== 'rPh').map((t) => t.textContent ?? '').join('');
  const strings = shared ? all(shared, 'si').map(textOf) : [];
  const styles = formats(xml(files, 'xl/styles.xml'));
  const date1904 = all(workbook, 'workbookPr')[0]?.getAttribute('date1904') === '1';

  const read = (index: number): Sheet => {
    const sheet = sheets[index] ?? sheets[0]!;
    const doc = xml(files, sheet.part);
    if (!doc) throw new ImportError(t('Sheet "{name}" cannot be read.', { name: sheet.name }));
    const rows: string[][] = [];
    let height = 0;
    let width = 0;
    const check = () => {
      if (height > LIMITS.rows || width > LIMITS.columns || height * width > LIMITS.cells) {
        throw new ImportError(t('The sheet is too large for a LaTeX table (at most {rows} rows, {columns} columns and {cells} cells).', { rows: LIMITS.rows, columns: LIMITS.columns, cells: LIMITS.cells }));
      }
    };
    all(doc, 'row').forEach((row, i) => {
      let next = 0;
      const r = Number(row.getAttribute('r') ?? i + 1) - 1;
      for (const cell of all(row, 'c')) {
        const at = reference(cell.getAttribute('r') ?? '') ?? [r, next];
        next = at[1] + 1;
        const type = cell.getAttribute('t');
        const raw = all(cell, 'v')[0]?.textContent ?? '';
        let value: string;
        if (type === 's') value = strings[Number(raw)] ?? '';
        else if (type === 'inlineStr') value = textOf(cell);
        else if (type === 'str' || type === 'e') value = raw;
        else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
        else value = raw === '' ? '' : display(raw, styles[Number(cell.getAttribute('s') ?? 0)] ?? null, date1904);
        if (value === '') continue;
        height = Math.max(height, at[0] + 1);
        width = Math.max(width, at[1] + 1);
        check();
        (rows[at[0]] ??= [])[at[1]] = value;
      }
    });
    const merges = all(doc, 'mergeCell').flatMap((m): Merge[] => {
      const [a, b] = (m.getAttribute('ref') ?? '').split(':').map(reference);
      // ranges reaching past the data are cut to it
      if (!a || !b || a[0] >= height || a[1] >= width) return [];
      return [{ r1: a[0], c1: a[1], r2: Math.min(b[0], height - 1), c2: Math.min(b[1], width - 1) }];
    }).slice(0, 1000);
    return { name: sheet.name, merges, rows: Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => rows[r]?.[c] ?? '')) };
  };
  return { sheets: sheets.map((s) => s.name), read };
}
