/**
 * Full-width figures, the boxes of a compound figure, and problems found on the page. Like
 * `edit.ts`, each edit changes only what it is about, and says why when it will not.
 */
import { parse, type SyntaxNode, type TextEdit, walk } from '@litcius/latex-model';
import { msg, t } from '../../i18n';
import type { Diagnostic } from '../../platform/types';
import { type Edits, REFUSALS } from './edit';
import type { FigureElement } from './model';

export const SPAN_REFUSALS = {
  here: msg('A full-width figure cannot be placed with [H]; change the placement first.'),
  nested: msg('It is inside another environment, which decides how wide it can be.'),
  columns: msg('Inside a multicols environment only full-width figures work.'),
  separator: msg('What stands between these parts is edited in the source.'),
} as const;
export type SpanRefusal = typeof SPAN_REFUSALS[keyof typeof SPAN_REFUSALS];

interface Range { from: number; to: number }

const content = (n: SyntaxNode): Range => ({ from: n.contentFrom!, to: n.contentTo! });
const slice = (text: string, r: Range) => text.slice(r.from, r.to);

function nodeAt(text: string, from: number): { node: SyntaxNode; ancestors: SyntaxNode[] } {
  let found: { node: SyntaxNode; ancestors: SyntaxNode[] } | null = null;
  walk(parse(text).root, (node, ancestors) => {
    if (node.type === 'environment' && node.from === from) found = { node, ancestors: [...ancestors] };
    return !found;
  });
  return found!;
}

/* ---------- column and page width ---------- */

/** `figure` to `figure*` and back. Going back, widths of the page become widths of the column. */
export function setSpan(text: string, figure: Range, full: boolean): Edits {
  const { node, ancestors } = nodeAt(text, figure.from);
  const around = ancestors.filter((a) => a.type === 'environment' && a.name !== 'document').map((a) => a.name!);
  if (around.some((n) => !n.startsWith('multicols'))) return SPAN_REFUSALS.nested;
  if (!full && around.length) return SPAN_REFUSALS.columns;
  const source = text.slice(figure.from, figure.to);
  if (full && /^\\begin\{figure\}[ \t]*\[[^\]]*H/.test(source)) return SPAN_REFUSALS.here;
  const begin = figure.from + '\\begin{figure'.length;
  const end = figure.from + source.lastIndexOf('\\end{figure') + '\\end{figure'.length;
  const edits: TextEdit[] = [begin, end].map((at) => ({ from: at, to: full ? at : at + 1, insert: full ? '*' : '' }));
  if (!full) {
    walk(node, (n) => {
      const sized = n.type === 'command' && n.name === 'includegraphics' ? n.args?.find((a) => a.type === 'optional')
        : n.type === 'environment' && n.name === 'subfigure' ? n.args?.find((a) => a.type === 'group') : undefined;
      if (sized) {
        // comments keep what they say
        for (const m of slice(text, sized).matchAll(/%[^\n]*|\\textwidth(?![A-Za-z])/g)) {
          const at = sized.from + m.index;
          if (m[0] === '\\textwidth') edits.push({ from: at, to: at + m[0].length, insert: '\\linewidth' });
        }
      }
      return true;
    });
  }
  return edits.sort((a, b) => a.from - b.from);
}

/* ---------- compound figures ---------- */

export interface Part {
  kind: 'subfigure' | 'subfloat';
  from: number;
  to: number;
  /** the width of a subfigure box; null for `\subfloat`, which is as wide as its content */
  width: Range | null;
  caption: Range | null;
  label: (Range & { name: string }) | null;
}

export function parts(text: string, figure: Range): Part[] {
  const out: Part[] = [];
  walk(nodeAt(text, figure.from).node, (n) => {
    const kind = n.type === 'environment' && n.name === 'subfigure' ? 'subfigure'
      : n.type === 'command' && n.name === 'subfloat' ? 'subfloat' : null;
    if (!kind) return true;
    const part: Part = { kind, from: n.from, to: n.to, width: null, caption: null, label: null };
    if (kind === 'subfigure') {
      const width = n.args?.find((a) => a.type === 'group');
      part.width = width ? content(width) : null;
    } else {
      const caption = n.args?.filter((a) => a.type === 'optional').at(-1);
      part.caption = caption ? content(caption) : null;
    }
    walk(n, (inner) => {
      if (inner.type !== 'command') return true;
      const arg = inner.args?.find((a) => a.type !== 'optional');
      if (inner.name === 'caption' && arg) part.caption = content(arg);
      if (inner.name === 'label' && arg) part.label = { ...content(arg), name: slice(text, content(arg)).trim() };
      return true;
    });
    out.push(part);
    return false;
  });
  return out;
}

const replace = (r: Range, insert: string): TextEdit[] => [{ from: r.from, to: r.to, insert }];

export function setPartWidth(text: string, figure: Range, at: number, width: string): Edits {
  const part = parts(text, figure)[at];
  const value = width.trim();
  if (!part?.width || !/^(\d*\.?\d+)?\s*(\\[A-Za-z]+|cm|mm|pt|in|em)$/.test(value)) return REFUSALS.computed;
  return replace(part.width, value);
}

export function setPartCaption(text: string, figure: Range, at: number, caption: string): Edits {
  const part = parts(text, figure)[at]!;
  let depth = 0;
  for (const c of caption.replace(/\\[\s\S]/g, '')) {
    depth += c === '{' ? 1 : c === '}' ? -1 : 0;
    // `]` would end the argument of \subfloat
    if (depth < 0 || c === '%' || (c === ']' && !depth && part.kind === 'subfloat')) return REFUSALS.caption;
  }
  if (depth || /\n\s*\n|\\par\b|\\end\{/.test(caption) || caption.endsWith('\\')) return REFUSALS.caption;
  if (part.caption) return replace(part.caption, caption);
  if (part.kind === 'subfloat') {
    const at = part.from + '\\subfloat'.length;
    return [{ from: at, to: at, insert: `[${caption}]` }];
  }
  const end = part.from + text.slice(part.from, part.to).lastIndexOf('\\end{subfigure');
  const before = part.label?.from !== undefined ? text.lastIndexOf('\\label', part.label.from) : end;
  return [{ from: before, to: before, insert: `\\caption{${caption}}` }];
}

export function setPartLabel(text: string, figure: Range, at: number, label: string): Edits {
  const part = parts(text, figure)[at]!;
  if (!label || /[\\{}%#]/.test(label)) return REFUSALS.label;
  if (part.label) return replace(part.label, label);
  if (!part.caption) return REFUSALS.noCaption;
  const after = part.caption.to + 1;
  return [{ from: after, to: after, insert: `\\label{${label}}` }];
}

/** Exchanges two parts; what stands between them stays. */
export function swapParts(text: string, figure: Range, at: number): Edits {
  const [a, b] = parts(text, figure).slice(at, at + 2);
  if (!a || !b) return [];
  return [...replace(a, slice(text, b)), ...replace(b, slice(text, a))];
}

export const SEPARATORS = { spread: '\\hfill', gap: '\\quad', row: '\\par\\medskip' } as const;
export type Separator = keyof typeof SEPARATORS;
const SPACING = /^(?:\s|~|%[ \t]*(?=\n)|\\(?:hfill|hfil|quad|qquad|par|smallskip|medskip|bigskip)(?![A-Za-z])|\\\\(?:\[[^\]]*\])?|\\[hv]space\*?\{[^}]*\})*$/;

/** How the part at `at` is set off from the next; null when it is not just spacing. */
export function separatorOf(text: string, figure: Range, at: number): Separator | 'none' | null {
  const [a, b] = parts(text, figure).slice(at, at + 2);
  if (!a || !b) return null;
  const between = text.slice(a.to, b.from);
  if (!SPACING.test(between)) return null;
  if (/\\par|\\\\|skip|\n[ \t\r]*\n/.test(between)) return 'row';
  return /\\hfill?\b/.test(between) ? 'spread' : /quad/.test(between) ? 'gap' : 'none';
}

export function setSeparator(text: string, figure: Range, at: number, kind: Separator): Edits {
  if (separatorOf(text, figure, at) === null) return SPAN_REFUSALS.separator;
  const [a, b] = parts(text, figure).slice(at, at + 2);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /[ \t]*$/.exec(text.slice(0, a!.from))![0];
  return replace({ from: a!.to, to: b!.from }, `${eol}${indent}${SEPARATORS[kind]}${eol}${indent}`);
}

/** Rows of subfigure boxes that are wider than the line, counted from the relative widths. */
export function crowdedRows(text: string, figure: Range): number {
  let sum = 0;
  let crowded = 0;
  parts(text, figure).forEach((part, i) => {
    const m = part.width && /^(\d*\.?\d+)?\s*\\(?:linewidth|textwidth|columnwidth|hsize)$/.exec(slice(text, part.width).trim());
    if (m) sum += Number(m[1] ?? 1);
    const next = separatorOf(text, figure, i);
    if (next === 'row' || next === null) {
      if (sum > 1.001) crowded++;
      sum = 0;
    }
  });
  return crowded;
}

/* ---------- problems ---------- */

export interface Conflict { message: string; /** a picture that fitting to its line would repair */ fit?: number }

const overlaps = (a: FigureElement['boxes'][number], b: FigureElement['boxes'][number]) => a.page === b.page
  && Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 4
  && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 4;

/** What can be told with certainty from the positions and from the compiler. */
export function conflicts(element: FigureElement, elements: FigureElement[], diagnostics: Diagnostic[]): Conflict[] {
  if (element.reason) return [];
  const out: Conflict[] = [];
  element.graphics.forEach((g, i) => {
    if (g.widths && g.boxes.some((b) => b.width > g.widths!.line + 1)) {
      out.push({ message: t('{path} is wider than its line.', { path: g.path }), fit: i });
    }
  });
  if (elements.some((o) => o !== element && !o.reason && o.boxes.some((b) => element.boxes.some((a) => overlaps(a, b))))) {
    out.push({ message: t('It overlaps another figure on the page.') });
  }
  for (const d of diagnostics) {
    if (d.file === element.file && d.line !== null && d.line >= element.line && d.line <= element.endLine
      && /Overfull|too large|multiply|undefined/i.test(d.message)) out.push({ message: d.message });
  }
  return out;
}
