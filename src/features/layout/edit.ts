/**
 * Source edits of the Layout Edit mode. Each changes only the option, argument or command it is
 * about, so that comments, other options and formatting stay as they are. A string result is the
 * reason why nothing may be changed.
 */
import { index, parse, type SyntaxNode, type TextEdit, walk } from '@litcius/latex-model';
import { msg } from '../../i18n';
import type { SourceGraphic, Widths } from './model';
import type { SpanRefusal } from './advanced';
import type { MoveRefusal } from './move';

type Range = { from: number; to: number };

export type Edits = TextEdit[] | Refusal | MoveRefusal | SpanRefusal;
export type Refusal = typeof REFUSALS[keyof typeof REFUSALS];
export const REFUSALS = {
  computed: msg('The size is written as an expression; edit it in the source.'),
  options: msg('The options of this picture have a form that is edited in the source.'),
  rotated: msg('The aspect ratio of a rotated picture cannot be changed here.'),
  environment: msg('The alignment is set by an environment inside the figure; edit it in the source.'),
  caption: msg('A caption may not hold a blank line, an unescaped % or unbalanced braces.'),
  label: msg('A label may not be empty or contain \\ { } % or #.'),
  noCaption: msg('Add a caption first: a label numbers the caption before it.'),
} as const;

interface Entry {
  key: string;
  /** the key and value, without surrounding blanks and comments */
  from: number;
  to: number;
  valueFrom: number;
  value: string;
}

/** The entries of a key=value list between `from` and `to`, with their places. */
function entries(text: string, from: number, to: number): Entry[] {
  const out: Entry[] = [];
  let depth = 0;
  let start = -1;
  let end = -1;
  let equals = -1;
  let valueStart = -1;
  const flush = () => {
    if (start < 0) return;
    const key = text.slice(start, equals < 0 ? end : equals).trim();
    out.push({ key, from: start, to: end, valueFrom: valueStart, value: valueStart < 0 ? '' : text.slice(valueStart, end) });
    start = equals = valueStart = -1;
  };
  for (let i = from; i < to; i++) {
    const c = text[i]!;
    if (c === '%') {
      while (i + 1 < to && text[i + 1] !== '\n') i++;
      continue;
    }
    if (c === ',' && depth === 0) {
      flush();
      continue;
    }
    if (/\s/.test(c)) continue;
    if (start < 0) start = i;
    else if (equals >= 0 && valueStart < 0) valueStart = i;
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '=' && depth === 0 && equals < 0) equals = i;
    end = i + 1;
  }
  flush();
  return out;
}

function command(text: string, from: number): SyntaxNode | null {
  let found: SyntaxNode | null = null;
  walk(parse(text).root, (n) => {
    if (n.type === 'command' && n.from === from) found = n;
    return !found;
  });
  return found;
}

/** The option list of the picture at `graphic`, or where one would be written. */
function options(text: string, graphic: SourceGraphic): { list: Entry[]; arg: SyntaxNode | null; at: number } | Refusal {
  const node = command(text, graphic.from);
  const optional = node?.args?.filter((a) => a.type === 'optional') ?? [];
  if (!node || optional.length > 1) return REFUSALS.options;
  const at = /^\\includegraphics\*?/.exec(text.slice(graphic.from))![0].length + graphic.from;
  const arg = optional[0] ?? null;
  return { arg, at, list: arg ? entries(text, arg.contentFrom!, arg.contentTo!) : [] };
}

const SIZE = /^(\{?)\s*(\d*\.?\d+)?\s*(\\[A-Za-z]+|cm|mm|pt|in|bp|pc|em|ex)?\s*(\}?)$/;
const number = (v: number, digits: number) => String(Math.round(v * 10 ** digits) / 10 ** digits);

/** `value` times `factor`, in the unit it is written in. */
function scaled(value: string, factor: number): string | null {
  const m = SIZE.exec(value);
  if (!m || (m[2] === undefined && !m[3]?.startsWith('\\')) || !!m[1] !== !!m[4]) return null;
  const relative = m[3]?.startsWith('\\');
  const next = number(Number(m[2] ?? 1) * factor, relative || !m[3] ? 3 : 2);
  return `${m[1]}${relative && next === '1' ? '' : next}${m[3] ?? ''}${m[4]}`;
}

/** Edits that replace values, drop entries and append `added` to the option list. */
function rewrite(text: string, found: { list: Entry[]; arg: SyntaxNode | null; at: number },
  values: Map<Entry, string>, drop: Entry[], added: string[]): TextEdit[] {
  const { list, arg, at } = found;
  if (!arg) return added.length ? [{ from: at, to: at, insert: `[${added.join(',')}]` }] : [];
  const kept = list.filter((e) => !drop.includes(e));
  if (!kept.length && !added.length && !/%/.test(text.slice(arg.from, arg.to))) return [{ from: arg.from, to: arg.to, insert: '' }];
  const edits: TextEdit[] = [...values].map(([e, v]) => ({ from: e.valueFrom, to: e.to, insert: v }));
  let cut = arg.contentFrom!;
  for (const e of drop) {
    // the entry and one comma next to it; comments stay
    const after = /^[ \t]*,[ \t]*/.exec(text.slice(e.to, arg.contentTo!));
    const before = /,[ \t]*$/.exec(text.slice(arg.contentFrom!, e.from));
    const from = !after && before ? Math.max(cut, e.from - before[0].length) : e.from;
    const to = e.to + (after ? after[0].length : 0);
    edits.push({ from, to, insert: '' });
    cut = to;
  }
  if (added.length) {
    const last = kept[kept.length - 1];
    edits.push({ from: last?.to ?? arg.contentFrom!, to: last?.to ?? arg.contentFrom!, insert: (last ? ',' : '') + added.join(',') });
  }
  return edits.sort((a, b) => a.from - b.from);
}

export interface Resize {
  /** new over old width and height; equal when the aspect ratio is kept */
  x: number;
  y: number;
  /** the size on the page now, in PDF points */
  width: number;
  height: number;
  widths: Widths;
}

/** Resizes one picture, keeping the units the source uses; else `\linewidth`. */
export function resize(text: string, graphic: SourceGraphic, to: Resize): Edits {
  const found = options(text, graphic);
  if (typeof found === 'string') return found;
  const by = (keys: string[]) => found.list.filter((e) => keys.includes(e.key)).at(-1);
  const width = by(['width']);
  const height = by(['height', 'totalheight']);
  const scale = by(['scale']);
  const values = new Map<Entry, string>();
  const free = Math.abs(to.x - to.y) > 1e-6;
  const added: string[] = [];
  const drop: Entry[] = [];
  const change = (entry: Entry, factor: number) => {
    const next = scaled(entry.value, factor);
    if (next === null) return false;
    values.set(entry, next);
    return true;
  };
  const newWidth = () => `width=${scaled('\\linewidth', (to.width * to.x) / to.widths.line)}`;
  if (free) {
    if (by(['angle'])) return REFUSALS.rotated;
    if (width) {
      if (!change(width, to.x)) return REFUSALS.computed;
    } else added.push(newWidth());
    if (height) {
      if (!change(height, to.y)) return REFUSALS.computed;
    } else added.push(`height=${number((to.height * to.y * 2.54) / 72, 2)}cm`);
    drop.push(...found.list.filter((e) => e.key === 'scale' || e.key === 'keepaspectratio'));
  } else if (width || height || scale) {
    for (const entry of [width, height, scale]) if (entry && !change(entry, to.x)) return REFUSALS.computed;
  } else added.push(newWidth());
  return rewrite(text, found, values, drop, added);
}

/** Sets the width as written by the user. */
export function setWidth(text: string, graphic: SourceGraphic, expression: string): Edits {
  const found = options(text, graphic);
  if (typeof found === 'string') return found;
  const value = expression.trim();
  if (scaled(value, 1) === null || !/[a-z]$/i.test(value)) return REFUSALS.computed;
  const width = found.list.filter((e) => e.key === 'width').at(-1);
  // a height or scale beside it would decide or distort the result
  const drop = found.list.filter((e) => ['height', 'totalheight', 'scale'].includes(e.key));
  return rewrite(text, found, new Map(width ? [[width, value]] : []), drop, width ? [] : [`width=${value}`]);
}

/** Back to the size the picture's file has. */
export function resetSize(text: string, graphic: SourceGraphic): Edits {
  const found = options(text, graphic);
  if (typeof found === 'string') return found;
  return rewrite(text, found, new Map(), found.list.filter((e) => ['width', 'height', 'totalheight', 'scale', 'keepaspectratio'].includes(e.key)), []);
}

/* ---------- the figure environment ---------- */

const environment = (text: string, figure: Range): SyntaxNode => {
  let found: SyntaxNode | null = null;
  walk(parse(text).root, (n) => {
    if (n.type === 'environment' && n.from === figure.from) found = n;
    return !found;
  });
  return found!;
};

/** Commands and environments directly in the figure, not in boxes or sub-figures within it. */
const direct = (node: SyntaxNode): SyntaxNode[] => node.children ?? [];

const beginning = (text: string, figure: Range): number =>
  /^\\begin\{figure\*?\}([ \t]*\[[^\]]*\])?/.exec(text.slice(figure.from))![0].length + figure.from;

export function setPlacement(text: string, figure: Range, placement: string): Edits {
  const option = environment(text, figure).args?.find((a) => a.type === 'optional');
  const insert = placement ? `[${placement}]` : '';
  if (option) return [{ from: option.from, to: option.to, insert }];
  const at = beginning(text, figure);
  return insert ? [{ from: at, to: at, insert }] : [];
}

export const ALIGNMENTS = { left: 'raggedright', center: 'centering', right: 'raggedleft' } as const;
export type Alignment = keyof typeof ALIGNMENTS;
const ALIGNING = Object.values(ALIGNMENTS) as string[];

export function alignmentOf(text: string, figure: Range): Alignment | null {
  const last = direct(environment(text, figure)).filter((n) => n.type === 'command' && ALIGNING.includes(n.name!)).at(-1);
  return (Object.keys(ALIGNMENTS) as Alignment[]).find((a) => ALIGNMENTS[a] === last?.name) ?? null;
}

/** The line break and indentation of the figure's content. */
function lineStart(text: string, figure: Range): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return eol + (/\n([ \t]*)\S/.exec(text.slice(figure.from, figure.to))?.[1] ?? '  ');
}

export function setAlignment(text: string, figure: Range, alignment: Alignment | null): Edits {
  const node = environment(text, figure);
  if (/\\begin\{(?:center|flushleft|flushright)\}/.test(text.slice(figure.from, figure.to))) return REFUSALS.environment;
  const found = direct(node).filter((n) => n.type === 'command' && ALIGNING.includes(n.name!));
  const insert = alignment ? `\\${ALIGNMENTS[alignment]}` : '';
  if (found.length) {
    return found.map((n) => {
      // a removed command takes its own line with it
      const alone = !insert && /(\r?\n)[ \t]*$/.exec(text.slice(0, n.from));
      return { from: alone ? n.from - alone[0].length : n.from, to: n.from + n.name!.length + 1, insert };
    });
  }
  const at = beginning(text, figure);
  return insert ? [{ from: at, to: at, insert: lineStart(text, figure) + insert }] : [];
}

const mainCommand = (text: string, figure: Range, name: string): SyntaxNode | undefined =>
  direct(environment(text, figure)).filter((n) => n.type === 'command' && n.name === name).at(-1);

const argumentOf = (node: SyntaxNode) => node.args!.filter((a) => a.type !== 'optional')[0]!;

function balanced(value: string): boolean {
  let depth = 0;
  for (const c of value.replace(/\\[\s\S]/g, '')) {
    if (c === '{') depth++;
    if (c === '}' && --depth < 0) return false;
    if (c === '%') return false;
  }
  return depth === 0;
}

export function setCaption(text: string, figure: Range, caption: string): Edits {
  if (!balanced(caption) || /\n\s*\n|\\par\b|\\end\{figure/.test(caption) || caption.endsWith('\\')) return REFUSALS.caption;
  const node = mainCommand(text, figure, 'caption');
  if (node) {
    const arg = argumentOf(node);
    return [{ from: arg.contentFrom!, to: arg.contentTo!, insert: caption }];
  }
  const label = mainCommand(text, figure, 'label');
  const end = environment(text, figure).contentTo!;
  const at = label?.from ?? text.slice(0, end).trimEnd().length;
  const insert = label ? `\\caption{${caption}}${lineStart(text, figure)}` : `${lineStart(text, figure)}\\caption{${caption}}`;
  return [{ from: at, to: at, insert }];
}

export function setLabel(text: string, figure: Range, label: string): Edits {
  if (!label || /[\\{}%#]/.test(label)) return REFUSALS.label;
  const node = mainCommand(text, figure, 'label');
  if (node) {
    const arg = argumentOf(node);
    return [{ from: arg.contentFrom!, to: arg.contentTo!, insert: label }];
  }
  const caption = mainCommand(text, figure, 'caption');
  if (!caption) return REFUSALS.noCaption;
  return [{ from: caption.to, to: caption.to, insert: `\\label{${label}}` }];
}

/** The references to `label` in one file, renamed. */
export function renameReferences(text: string, path: string, label: string, next: string): TextEdit[] {
  return index(text, path).refs.filter((r) => r.name === label).map((r) => ({ from: r.from, to: r.to, insert: next }));
}
