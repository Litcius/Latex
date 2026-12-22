import type { EquationEnv, EquationModel, EquationRow, ParseResult, Range, RenderOptions, SyntaxNode, TextEdit } from './types';
import { parse, walk } from './parser';
import { detectEol } from './edits';
import { EQUATION_ENVS, argText, groupArgs } from './nodes';
import { removeCommand, indentOf } from './table';

const MULTILINE = new Set<EquationEnv>(['align', 'gather', 'alignat', 'eqnarray', 'flalign']);
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const isEquation = (n: SyntaxNode) =>
  n.type === 'math' || (n.type === 'environment' && (EQUATION_ENVS.has(n.name!) || n.name === 'math'));

const isCommand = (n: SyntaxNode, ...names: string[]) => n.type === 'command' && names.includes(n.name!);
/** `\label{..}`; other forms of the command (plain TeX's `\label[..]`) stay part of the formula. */
const isLabel = (n: SyntaxNode) => isCommand(n, 'label') && groupArgs(n).length > 0;

function trimmed(source: string, from: number, to: number): Range {
  while (from < to && /\s/.test(source[from]!)) from++;
  while (to > from && /\s/.test(source[to - 1]!)) to--;
  return { from, to };
}

function splitRows(source: string, node: SyntaxNode, content: Range, starred: boolean): EquationRow[] {
  const rows: EquationRow[] = [];
  let from = content.from;
  let label: string | null = null;
  let numbered = !starred;
  const push = (to: number) => {
    const range = trimmed(source, from, to);
    rows.push({ latex: source.slice(range.from, range.to), label, numbered, src: range });
    label = null;
    numbered = !starred;
  };
  for (const child of node.children!) {
    if (child.from < content.from || child.to > content.to) continue;
    if (isLabel(child)) label = argText(source, groupArgs(child)[0]);
    else if (isCommand(child, 'nonumber', 'notag')) numbered = false;
    else if (isCommand(child, '\\')) {
      push(child.from);
      from = child.to;
    }
  }
  if (trimmed(source, from, content.to).from < content.to || !rows.length) push(content.to);
  return rows;
}

/** Parses the first equation (math or equation environment) in `range`. */
export function parseEquation(source: string, range?: Range): ParseResult<EquationModel> {
  let found: SyntaxNode | null = null;
  walk(parse(source).root, (n) => {
    if (found) return false;
    if (range && (n.to <= range.from || n.from >= Math.max(range.to, range.from + 1))) return false;
    if (isEquation(n)) found = n;
    return !found;
  });
  const node = found as SyntaxNode | null;
  if (!node) return fail('no equation found');
  if (!node.closed) return fail('unterminated equation');
  const environment = node.type === 'environment';
  const name = environment ? node.name! : '';
  const starred = name.endsWith('*');
  const env = name.replace('*', '') as EquationEnv;
  const extraNode = env === 'alignat' ? groupArgs(node)[0] : undefined;
  if (env === 'alignat' && !extraNode) return fail('alignat needs a column count');
  const content = { from: extraNode ? extraNode.to : node.contentFrom!, to: node.contentTo! };
  const body = trimmed(source, content.from, content.to);
  const labelNode = node.children!.find((c) => c.from >= content.from && isLabel(c)) ?? null;
  if (labelNode && !MULTILINE.has(env)) {
    if (labelNode.from === body.from) body.from = trimmed(source, labelNode.to, body.to).from;
    else if (labelNode.to === body.to) body.to = trimmed(source, body.from, labelNode.from).to;
  }
  const model: EquationModel = {
    env,
    starred,
    delimiters: environment ? 'env' : (node.delim as EquationModel['delimiters']),
    body: source.slice(body.from, body.to),
    label: labelNode ? argText(source, groupArgs(labelNode)[0]) : null,
    rows: MULTILINE.has(env)
      ? splitRows(source, node, content, starred)
      : [{ latex: source.slice(body.from, body.to), label: null, numbered: environment && !starred && env !== 'displaymath' && env !== 'math' }],
    extra: extraNode ? argText(source, extraNode) : '',
    source: {
      from: node.from, to: node.to, text: source.slice(node.from, node.to), body,
      label: labelNode ? { from: labelNode.from, to: labelNode.to } : null, parsed: '',
    },
  };
  return { ok: true, model };
}

/** A row without its `\label` and `\nonumber`/`\notag`. */
export const equationRowCore = (latex: string): string =>
  latex.replace(/[ \t]*\\label\{[^{}]*\}/g, '').replace(/[ \t]*\\(?:nonumber|notag)(?![a-zA-Z])/g, '').trim();

const labelsIn = (latex: string) => [...latex.matchAll(/\\label\{([^{}]*)\}/g)].map((m) => m[1]!.trim());

/** The source of a row, rewritten only where it disagrees with the row's label and numbering. */
function composeRow(row: EquationRow, starred: boolean): string {
  const labels = labelsIn(row.latex);
  const unnumbered = /\\(?:nonumber|notag)(?![a-zA-Z])/.test(row.latex);
  const labelOk = row.label === null ? labels.length === 0 : labels.length === 1 && labels[0] === row.label;
  if (labelOk && (starred || unnumbered === !row.numbered)) return row.latex;
  let text = equationRowCore(row.latex);
  if (row.label !== null) text += ` \\label{${row.label}}`;
  if (!starred && !row.numbered) text += ' \\nonumber';
  return endsWithComment(row.latex) ? row.latex : text;
}

const endsWithComment = (s: string) => /(?:^|[^\\])(?:\\\\)*%[^\r\n]*$/.test(s);

const renderRows = (rows: readonly EquationRow[], eol: string, indent: string, starred: boolean): string =>
  rows.map((row) => composeRow(row, starred)).join(` \\\\${eol}${indent}`);

export function renderEquation(model: EquationModel, opts: RenderOptions = {}): string {
  const eol = opts.eol ?? '\n';
  const indent = opts.indent ?? '  ';
  // a body ending in a comment must not swallow the closing delimiter
  const tail = /(?:^|[^\\])(?:\\\\)*%[^\r\n]*$/.test(model.body) ? eol : '';
  const body = model.body.split(/\r\n|\r|\n/).join(eol + indent);
  if (model.delimiters === '$') return `$${model.body}${tail}$`;
  if (model.delimiters === '\\(') return `\\(${model.body}${tail}\\)`;
  const label = model.label !== null && !model.body.includes('\\label') ? `${eol}${indent}\\label{${model.label}}` : '';
  if (model.delimiters === '$$') return `$$${eol}${indent}${body}${label}${eol}$$`;
  if (model.delimiters === '\\[') return `\\[${eol}${indent}${body}${label}${eol}\\]`;
  const name = (model.env || 'equation') + (model.starred ? '*' : '');
  const extra = model.env === 'alignat' ? `{${model.extra || '1'}}` : '';
  return `\\begin{${name}}${extra}${label}${eol}${indent}${body}${eol}\\end{${name}}`;
}

/** Minimal edits turning the equation parsed from `source` as `original` into `next`. */
export function replaceEquation(source: string, original: EquationModel, next: EquationModel): TextEdit[] {
  const src = original.source;
  if (!src || source.slice(src.from, src.to) !== src.text) {
    throw new Error('replaceEquation: the model was not parsed from this source');
  }
  const eol = detectEol(source);
  const base = indentOf(source, src.from);
  const rowsChanged = JSON.stringify(original.rows) !== JSON.stringify(next.rows)
    && original.body === next.body && MULTILINE.has(original.env);
  const wanted = { ...next };
  /* With the same rows in the same places, only the rows that differ are rewritten. */
  const inPlace = rowsChanged && original.delimiters === next.delimiters && original.extra === next.extra
    && MULTILINE.has(next.env) && original.rows.length === next.rows.length
    && next.rows.every((r, i) => r.src && r.src.from === original.rows[i]!.src?.from);
  if (rowsChanged) wanted.body = renderRows(next.rows, eol, base + '  ', next.starred);
  if (original.delimiters !== next.delimiters || original.extra !== next.extra
    || (original.env === 'alignat') !== (next.env === 'alignat')) {
    const rendered = renderEquation(wanted, { eol }).split(eol).join(eol + base);
    return [{ from: src.from, to: src.to, insert: rendered }];
  }
  const edits: TextEdit[] = [];
  if (next.delimiters === 'env' && (original.env !== next.env || original.starred !== next.starred)) {
    const name = (next.env || 'equation') + (next.starred ? '*' : '');
    const beginEnd = source.indexOf('}', src.from) + 1;
    edits.push({ from: src.from, to: beginEnd, insert: `\\begin{${name}}` });
    edits.push({ from: source.lastIndexOf('\\end', src.to - 1), to: src.to, insert: `\\end{${name}}` });
  }
  const label = src.label;
  const inBody = !!label && label.from >= src.body.from && label.to <= src.body.to;
  let body = wanted.body;
  const labelChanged = original.label !== next.label;
  if (labelChanged && label) {
    const oldText = source.slice(label.from, label.to);
    const newText = next.label === null ? '' : `\\label{${next.label}}`;
    if (inBody) body = body.replace(oldText, newText);
    else if (next.label === null) edits.push(removeCommand(source, label));
    else edits.push({ from: label.from, to: label.to, insert: newText });
  }
  if (inPlace) {
    next.rows.forEach((row, i) => {
      const range = original.rows[i]!.src!;
      const before = original.rows[i]!;
      if (row.latex === before.latex && row.label === before.label && row.numbered === before.numbered
        && original.starred === next.starred) return;
      const insert = composeRow(row, next.starred);
      if (insert !== source.slice(range.from, range.to)) edits.push({ from: range.from, to: range.to, insert });
    });
  } else if (body !== original.body) {
    if (/(?:^|[^\\])(?:\\\\)*%[^\r\n]*$/.test(body) && !/^[\r\n]/.test(source.slice(src.body.to))) body += eol;
    edits.push({ from: src.body.from, to: src.body.to, insert: body });
  }
  if (!MULTILINE.has(next.env) && labelChanged && !label && next.label !== null && !wanted.body.includes(`\\label{${next.label}}`)) {
    const at = src.body.to;
    edits.push({ from: at, to: at, insert: `${eol}${indentOf(source, src.body.from) || base + '  '}\\label{${next.label}}` });
  }
  return edits.sort((a, b) => a.from - b.from || a.to - b.to);
}

/* ---------- equivalence ---------- */

const ALIASES: Record<string, string> = {
  '\\le': '\\leq', '\\ge': '\\geq', '\\ne': '\\neq', '\\to': '\\rightarrow', '\\gets': '\\leftarrow',
  '\\dfrac': '\\dfrac', '\\{': '\\lbrace', '\\}': '\\rbrace', '\\|': '\\Vert', '\\lvert': '|', '\\rvert': '|', '\\ast': '*',
};

/** Tokens of a formula, with comments, spacing and braces around a single token removed. */
function mathTokens(latex: string): string[] {
  const tokens: string[] = [];
  const re = /%[^\r\n]*|\\(?:text[a-z]{0,2}|mbox|operatorname\*?|mathrm|label)\s*\{(?:[^{}]|\{[^{}]*\})*\}|\\[a-zA-Z]+\*?|\\[\s\S]|\s+|[\s\S]/g;
  for (const m of latex.matchAll(re)) {
    const t = m[0];
    if (t[0] === '%' || /^\s+$/.test(t) || t === '\\ ') continue;
    tokens.push(ALIASES[t] ?? t);
  }
  const out: string[] = [];
  for (const t of tokens) {
    if (t === '}' && out[out.length - 2] === '{') {
      const inner = out.pop()!;
      out.pop();
      out.push(inner);
    } else out.push(t);
  }
  return out;
}

/** True when two formulas differ only in spacing, redundant braces and common synonyms. */
export function mathEquivalent(a: string, b: string): boolean {
  const x = mathTokens(a);
  const y = mathTokens(b);
  return x.length === y.length && x.every((t, i) => t === y[i]);
}
