/** What plots and diagrams share: the figure around a tikzpicture, markers and checks. */
import { parse, walk, type SyntaxNode, type TextEdit } from '@litcius/latex-model';
import { t } from '../i18n';

export interface Wrapper {
  /** the marker comment (if any) through \end{tikzpicture}, as offsets into the object */
  from: number;
  to: number;
  code: string;
  indent: string;
  figure: boolean;
  caption: { from: number; to: number; value: string } | null;
  label: { from: number; to: number; value: string } | null;
}

const MARKER = /(?:(?<![^\n])[ \t]*% litcius-[^\n]*\n)+[ \t]*$/;

/** Finds the drawing inside an object (a figure or a bare tikzpicture), or says why it cannot. */
export function locateDrawing(source: string): Wrapper | { reason: string } {
  const found: Record<string, SyntaxNode[]> = { tikz: [], caption: [], label: [] };
  let figure = false;
  walk(parse(source).root, (n) => {
    if (n.type === 'environment' && (n.name === 'figure' || n.name === 'figure*')) figure = true;
    if (n.type === 'environment' && n.name === 'tikzpicture') {
      found.tikz!.push(n);
      return false;
    }
    if (n.type === 'command' && (n.name === 'caption' || n.name === 'label')) found[n.name]!.push(n);
    return true;
  });
  const [tikz, extra] = found.tikz!;
  if (!tikz || !tikz.closed) return { reason: t('there is no complete tikzpicture') };
  if (extra) return { reason: t('the figure holds several drawings') };
  if (found.caption!.length > 1 || found.label!.length > 1) return { reason: t('the figure has several captions or labels') };
  const before = source.slice(0, tikz.from);
  const marker = MARKER.exec(before);
  const from = marker && marker.index + marker[0].length === before.length ? marker.index : tikz.from;
  const lineStart = source.lastIndexOf('\n', tikz.from - 1) + 1;
  const indent = /^[ \t]*/.exec(source.slice(lineStart, tikz.from))![0];
  const argument = (node: SyntaxNode | undefined) => {
    const open = node ? source.indexOf('{', node.from) : -1;
    if (!node || open < 0 || source[node.to - 1] !== '}') return null;
    return { from: open + 1, to: node.to - 1, value: source.slice(open + 1, node.to - 1) };
  };
  const start = source.slice(from).startsWith(indent) ? from + indent.length : from;
  return {
    from: start, to: tikz.to, code: unindent(source.slice(start, tikz.to), indent), indent, figure,
    caption: argument(found.caption![0]), label: argument(found.label![0]),
  };
}

const unindent = (code: string, indent: string) =>
  code.split(/\r?\n/).map((line, i) => (i && line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n');

/** Edits of an existing object that replace the drawing and set its caption and label. */
export function drawingEdits(object: string, offset: number, at: Wrapper, code: string, caption: string, label: string): TextEdit[] {
  const eol = object.includes('\r\n') ? '\r\n' : '\n';
  const edits: TextEdit[] = [];
  const put = (from: number, to: number, insert: string) => edits.push({ from: offset + from, to: offset + to, insert });
  if (code !== at.code) put(at.from, at.to, code.split('\n').join(eol + at.indent));
  if (!at.figure) return edits;
  let added = '';
  if (at.caption) {
    if (caption !== at.caption.value) put(at.caption.from, at.caption.to, caption);
  } else if (caption) added += `${eol}${at.indent}\\caption{${caption}}`;
  if (at.label) {
    if (label !== at.label.value) put(at.label.from, at.label.to, label);
  } else if (label) added += `${eol}${at.indent}\\label{${label}}`;
  if (added) put(at.to, at.to, added);
  return edits;
}

/** A new figure around a drawing. */
export function wrapDrawing(code: string, caption: string, label: string): string {
  const inner = code.split('\n').map((l) => (l ? `  ${l}` : l));
  return [
    '\\begin{figure}[htbp]', '  \\centering', ...inner,
    ...(caption ? [`  \\caption{${caption}}`] : []),
    ...(label ? [`  \\label{${label}}`] : []),
    '\\end{figure}',
  ].join('\n');
}

/** Why `text` cannot be written inside braces, or null. */
export function texProblem(source: string): string | null {
  // keys may hold any of these characters
  const text = source.replace(/\\(label|ref|eqref|cref|cite[a-z]*|url)\{[^{}]*\}/g, '');
  let depth = 0;
  let math = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; if (i >= text.length) return t('ends with a lone backslash'); }
    else if (c === '{') depth++;
    else if (c === '}') { if (--depth < 0) return t('has an unmatched }'); }
    else if (c === '$') math = !math;
    else if (!math && (c === '_' || c === '^' || c === '#' || c === '&')) return t('has a {char} outside math (write \\{escaped} or use $…$)', { char: c!, escaped: c === '^' ? '^{}' : c! });
    else if (c === '%') return t('has a % that would comment out the rest (write \\%)');
  }
  if (depth) return t('has an unmatched {');
  return math ? t('has an unclosed $') : null;
}

/** FNV-1a of the code, ignoring indentation and line ends, to notice edits made by hand. */
export function codeHash(code: string): string {
  const text = code.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
