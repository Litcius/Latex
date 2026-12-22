import type { Align, TableCell, TableModel } from './types';
import { emptyCell, emptyTable, seal } from './tableOps';

/** RFC 4180 parsing; `auto` picks tab, semicolon or comma from the first line. */
export function parseDelimited(text: string, delimiter: ',' | '\t' | ';' | 'auto' = 'auto'): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let sep = delimiter as string;
  if (delimiter === 'auto') {
    let quoted = false;
    const counts: Record<string, number> = { '\t': 0, ',': 0, ';': 0 };
    for (const c of text) {
      if (c === '"') quoted = !quoted;
      else if (!quoted && c === '\n') break;
      else if (!quoted && c in counts) counts[c]!++;
    }
    sep = counts['\t']! > 0 ? '\t' : counts[';']! > counts[',']! ? ';' : ',';
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    let value = '';
    if (text[i] === '"') {
      i++;
      while (i < n) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') { value += '"'; i += 2; continue; }
          i++;
          break;
        }
        value += text[i++];
      }
    }
    const start = i;
    while (i < n && text[i] !== sep && text[i] !== '\n' && text[i] !== '\r') i++;
    row.push(value + text.slice(start, i));
    if (text[i] === sep) {
      i++;
      if (i === n) row.push('');
      continue;
    }
    if (text[i] === '\r') i++;
    if (text[i] === '\n') i++;
    rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return rows;
}

const ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$', '&': '\\&', '%': '\\%', '#': '\\#', _: '\\_',
  '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
};

/**
 * Escapes plain text for LaTeX. Line breaks become spaces. Deliberately not idempotent: escaping
 * already escaped text shows the escape sequences literally, so apply it exactly once to plain text.
 */
export function escapeLatex(text: string): string {
  return text.replace(/[\\{}$&%#_~^]/g, (c) => ESCAPES[c]!).replace(/[\r\n]+/g, ' ');
}

const NUMBER = /^\s*[-+]?(?:\d+(?:[.,]\d+)*|\.\d+)(?:[eE][-+]?\d+)?\s*%?\s*$/;

/** Builds a booktabs table from plain text values. Numeric columns are right aligned. */
export function tableFromMatrix(
  matrix: readonly (readonly string[])[],
  options: { headerRows?: number; escape?: boolean } = {},
): TableModel {
  const ncols = Math.max(1, ...matrix.map((r) => r.length));
  const model = emptyTable(Math.max(1, matrix.length), ncols);
  const header = Math.max(0, Math.min(options.headerRows ?? (matrix.length > 1 ? 1 : 0), matrix.length - 1));
  const escape = options.escape === false ? (s: string) => s : escapeLatex;
  matrix.forEach((values, r) => values.forEach((value, c) => (model.rows[r]!.cells[c]!.content = escape(value.trim()))));
  if (header) model.rows[header]!.rulesAbove = [{ kind: 'midrule' }];
  model.columns.forEach((column, c) => {
    const body = matrix.slice(header).map((r) => r[c]?.trim() ?? '').filter(Boolean);
    if (body.length && body.every((v) => NUMBER.test(v))) column.type = 'r';
  });
  return model;
}

/* ---------- HTML ---------- */

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '\u2013', mdash: '\u2014', times: '\u00d7',
  plusmn: '\u00b1', deg: '\u00b0', micro: '\u00b5', hellip: '\u2026', minus: '\u2212', copy: '\u00a9',
};
const decode = (s: string) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, name: string) => {
  if (name[0] !== '#') return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : m;
  const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});

interface HtmlCell {
  runs: { text: string; bold: boolean; italic: boolean }[][];
  colspan: number; rowspan: number; header: boolean; align: Align | null;
}

const attribute = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? m[1] ?? m[2] ?? m[3]! : null;
};

/** Reads the first table of an HTML fragment (as pasted from a browser or spreadsheet). */
export function tableFromHtml(html: string): TableModel | null {
  const token = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</gi;
  const rows: HtmlCell[][] = [];
  let cell: HtmlCell | null = null;
  let depth = 0;
  const bold: boolean[] = [];
  const italic: boolean[] = [];
  let headRows = 0;
  let inHead = false;
  for (let m = token.exec(html); m; m = token.exec(html)) {
    const [whole, skipped, closing, rawName, attrs = ''] = m;
    if (skipped || whole.startsWith('<!--')) continue;
    if (!rawName) {
      if (!cell || depth !== 1) continue;
      cell.runs[cell.runs.length - 1]!.push({ text: decode(whole), bold: bold.includes(true), italic: italic.includes(true) });
      continue;
    }
    const name = rawName.toLowerCase();
    const close = closing === '/';
    if (name === 'table') {
      depth += close ? -1 : 1;
      if (depth === 0) break;
      continue;
    }
    if (depth !== 1) continue;
    if (name === 'thead') inHead = !close;
    else if (name === 'tr') {
      cell = null;
      if (!close) {
        rows.push([]);
        if (inHead) headRows++;
      }
    } else if (name === 'td' || name === 'th') {
      cell = null;
      bold.length = italic.length = 0;
      if (close) continue;
      if (!rows.length) rows.push([]);
      const style = attribute(attrs, 'style') ?? '';
      const align = (/text-align\s*:\s*(left|center|right)/i.exec(style)?.[1] ?? attribute(attrs, 'align'))?.toLowerCase();
      const span = (a: string) => Math.max(1, Math.min(100, Number(attribute(attrs, a)) || 1));
      cell = {
        runs: [[]], colspan: span('colspan'), rowspan: span('rowspan'), header: name === 'th',
        align: align === 'center' ? 'c' : align === 'right' ? 'r' : align === 'left' ? 'l' : null,
      };
      if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(style)) bold.push(true);
      if (/font-style\s*:\s*italic/i.test(style)) italic.push(true);
      rows[rows.length - 1]!.push(cell);
    } else if (cell && (name === 'b' || name === 'strong')) {
      if (close) bold.pop();
      else bold.push(true);
    } else if (cell && (name === 'i' || name === 'em')) {
      if (close) italic.pop();
      else italic.push(true);
    } else if (cell && (name === 'br' || (close && (name === 'p' || name === 'div')))) cell.runs.push([]);
  }
  while (rows.length && !rows[rows.length - 1]!.length) rows.pop();
  if (!rows.length) return null;

  // Place cells on a grid, honouring the slots taken by rowspans.
  const grid: (TableCell | undefined)[][] = rows.map(() => []);
  const owners: { r: number; c: number; html: HtmlCell }[] = [];
  let ncols = 0;
  rows.forEach((list, r) => {
    let c = 0;
    for (const item of list) {
      while (grid[r]![c]) c++;
      let width = 1;
      while (width < item.colspan && !grid[r]![c + width]) width++;
      const height = Math.min(item.rowspan, rows.length - r);
      const origin = fromHtmlCell(item);
      origin.colspan = width;
      origin.rowspan = height;
      for (let dr = 0; dr < height; dr++) {
        const part = dr === 0 ? origin : { ...emptyCell(), covered: true, colspan: width };
        grid[r + dr]![c] = part;
        for (let k = 1; k < width; k++) grid[r + dr]![c + k] = { ...part, colspan: 0 };
      }
      owners.push({ r, c, html: item });
      c += width;
      ncols = Math.max(ncols, c);
    }
  });
  if (!ncols) return null;
  const model = emptyTable(rows.length, ncols);
  grid.forEach((slots, r) => {
    const cells: TableCell[] = [];
    for (let c = 0; c < ncols; c++) {
      const part = slots[c];
      if (!part) cells.push(emptyCell());
      else if (part.colspan > 0) cells.push(part);
    }
    model.rows[r]!.cells = cells;
  });
  let header = headRows;
  if (!header) while (header < rows.length && rows[header]!.length && rows[header]!.every((c) => c.header)) header++;
  if (header > 0 && header < rows.length) model.rows[header]!.rulesAbove = [{ kind: 'midrule' }];
  model.columns.forEach((column, c) => {
    const aligns = owners.filter((o) => o.c === c && o.html.colspan === 1 && o.r >= header).map((o) => o.html.align);
    if (aligns.length && aligns.every((a) => a === aligns[0]) && aligns[0]) column.type = aligns[0];
  });
  return seal(model);
}

function fromHtmlCell(item: HtmlCell): TableCell {
  const cell = emptyCell();
  const runs = item.runs.flat().filter((r) => r.text.trim());
  cell.bold = runs.length > 0 && runs.every((r) => r.bold);
  cell.italic = runs.length > 0 && runs.every((r) => r.italic);
  const lines = item.runs.map((line) => {
    let out = '';
    for (const run of line) {
      let text = escapeLatex(run.text.replace(/[\s\u00a0]+/g, ' '));
      if (text.trim()) {
        if (run.italic && !cell.italic) text = `\\textit{${text}}`;
        if (run.bold && !cell.bold) text = `\\textbf{${text}}`;
      }
      out += text;
    }
    return out.replace(/ +/g, ' ').trim();
  }).filter(Boolean);
  cell.content = lines.join(' \\\\ ');
  if (lines.length > 1) cell.multiline = 'makecell';
  return cell;
}
