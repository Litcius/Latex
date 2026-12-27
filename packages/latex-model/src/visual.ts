/** What a block editor needs beyond the block list: incremental update, nesting and structural edits. */
import type { Block, SyntaxNode, TextEdit } from './types';
import { parse, walk } from './parser';
import { detectEol } from './edits';
import { blocks, blocksOfNodes } from './blocks';
import { SECTION_LEVELS, argText, groupArgs, optionalArgs } from './nodes';

/* ---------- incremental update ---------- */

export interface BlockUpdate {
  blocks: Block[];
  /** `previous.slice(at, at + removed)` became `blocks.slice(at, at + added)` */
  at: number;
  removed: number;
  added: number;
}

const shifted = (b: Block, by: number): Block =>
  by === 0 ? b : { ...b, from: b.from + by, to: b.to + by, contentFrom: b.contentFrom + by, contentTo: b.contentTo + by };

const alike = (a: Block, b: Block) =>
  a.kind === b.kind && a.to - a.from === b.to - b.from && a.contentFrom - a.from === b.contentFrom - b.from
  && a.contentTo - a.from === b.contentTo - b.from;

/** Nothing in the slice can change how the text around it is read. */
function selfContained(nodes: SyntaxNode, slice: string): boolean {
  if (/\\(?:begin|end)\s*\{document\}/.test(slice)) return false;
  let ok = true;
  walk(nodes, (n) => {
    if (n.type === 'error' || n.type === 'raw' || n.closed === false) ok = false;
    return ok;
  });
  return ok;
}

/** The changed stretch: `[from, oldTo)` of `a` became `[from, newTo)` of `b`. */
export function changedRange(a: string, b: string): { from: number; oldTo: number; newTo: number } {
  const limit = Math.min(a.length, b.length);
  // whole chunks first: comparing strings natively is far faster than character by character
  const CHUNK = 4096;
  let from = 0;
  while (from + CHUNK <= limit && a.slice(from, from + CHUNK) === b.slice(from, from + CHUNK)) from += CHUNK;
  while (from < limit && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let tail = 0;
  while (tail + CHUNK <= limit - from && a.slice(a.length - tail - CHUNK, a.length - tail) === b.slice(b.length - tail - CHUNK, b.length - tail)) tail += CHUNK;
  while (tail < limit - from && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  return { from, oldTo: a.length - tail, newTo: b.length - tail };
}

/**
 * `blocks(next)`, computed from the blocks of `previous` by reading only the neighbourhood of the
 * change when that is provably the same, else from scratch. Block ids are only unique after a full read.
 */
export function updateBlocks(old: Block[], previous: string, next: string): BlockUpdate {
  const full = (): BlockUpdate => {
    const list = blocks(next);
    return { blocks: list, at: 0, removed: old.length, added: list.length };
  };
  const change = changedRange(previous, next);
  if (change.from === change.oldTo && change.from === change.newTo) return { blocks: old, at: 0, removed: 0, added: 0 };
  if (old.length < 2) return full();
  // binary search for the first block ending at or after the change
  let lo = 0;
  let hi = old.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (old[mid]!.to < change.from) lo = mid + 1;
    else hi = mid;
  }
  let last = lo;
  while (last + 1 < old.length && old[last + 1]!.from <= change.oldTo) last++;
  let first = lo - 1;
  last += 1;
  /*
   * The window has an ordinary block on each side of the change that must come out exactly as it
   * was. At the ends of the text (or of the document body) there is no such neighbour.
   */
  const preamble = old[0]!.id === 'preamble';
  const bodyEnd = old[old.length - 1]!.id === 'end' ? old.length - 1 : old.length;
  if ((preamble && lo === 0) || last > bodyEnd) return full();
  const open = first < (preamble ? 1 : 0);
  if (open) first = preamble ? 1 : 0;
  const closed = last >= bodyEnd;
  if (closed) last = bodyEnd - 1;
  if (first > last) return full();
  const delta = next.length - previous.length;
  const from = old[first]!.from;
  const oldTo = old[last]!.to;
  const to = oldTo + delta;
  if (from > change.from || oldTo < change.oldTo || (open && change.from <= from && preamble)) return full();
  const slice = next.slice(from, to);
  const oldSlice = previous.slice(from, oldTo);
  // the text after the window must stay on its own line, not be taken into a comment or command
  if (closed && bodyEnd < old.length && !/\s$/.test(slice)) return full();
  if (preamble && open && /^\s/.test(slice)) return full();
  const tree = parse(slice);
  if (!selfContained(tree.root, slice) || !selfContained(parse(oldSlice).root, oldSlice)) return full();
  const window = blocksOfNodes(slice, tree.root.children!, 0, slice.length).map((b) => shifted(b, from));
  const head = window[0];
  const end = window[window.length - 1];
  if (!head || !end) return full();
  if (!open && (window.length < 2 || !alike(head, old[first]!)
    || next.slice(head.from, head.to) !== previous.slice(old[first]!.from, old[first]!.to))) return full();
  if (!closed && (window.length < 2 || !alike(end, shifted(old[last]!, delta))
    || next.slice(end.from, end.to) !== previous.slice(old[last]!.from, oldTo))) return full();
  const list = [...old.slice(0, first), ...window, ...old.slice(last + 1).map((b) => shifted(b, delta))];
  return { blocks: list, at: first, removed: last - first + 1, added: window.length };
}

/* ---------- nesting ---------- */

const offset = (list: Block[], by: number) => list.map((b) => shifted(b, by));

/** Blocks of the source stretch `[from, to)`, with offsets into `source`. */
export function childBlocks(source: string, from: number, to: number): Block[] {
  const slice = source.slice(from, to);
  return offset(blocksOfNodes(slice, parse(slice).root.children!, 0, slice.length), from);
}

export interface EnvironmentView {
  name: string;
  /** the optional argument naming a theorem and the like */
  title: { from: number; to: number } | null;
  contentFrom: number;
  contentTo: number;
}

/** The environment starting at or after `from`, the outermost one. */
function environmentAt(source: string, from: number, to: number): SyntaxNode | null {
  const node = parse(source.slice(from, to)).root.children!.find((n) => n.type === 'environment');
  return node ?? null;
}

export function environmentView(source: string, block: Block): EnvironmentView | null {
  const node = environmentAt(source, block.contentFrom, block.contentTo);
  if (!node?.closed) return null;
  const at = block.contentFrom;
  const optional = optionalArgs(node)[0];
  const lastArg = node.args?.length ? node.args[node.args.length - 1]!.to : node.contentFrom!;
  return {
    name: node.name!,
    title: optional ? { from: at + optional.contentFrom!, to: at + optional.contentTo! } : null,
    contentFrom: at + Math.max(node.contentFrom!, lastArg),
    contentTo: at + node.contentTo!,
  };
}

export interface ListItemView {
  /** start of `\item` */
  from: number;
  /** end of the last thing in the item */
  to: number;
  /** label of `\item[..]` */
  label: { from: number; to: number } | null;
  contentFrom: number;
  contentTo: number;
}
export interface ListView { env: string; from: number; to: number; contentFrom: number; contentTo: number; items: ListItemView[] }

export function listView(source: string, block: { contentFrom: number; contentTo: number }): ListView | null {
  const at = block.contentFrom;
  const node = environmentAt(source, at, block.contentTo);
  if (!node?.closed) return null;
  const children = node.children!.filter((c) => c.from >= node.contentFrom!);
  const marks = children.filter((c) => c.type === 'command' && c.name === 'item');
  // anything but comments before the first item cannot be shown as an item
  const stray = children.some((c) => c.from < (marks[0]?.from ?? node.contentTo!) && !['whitespace', 'parbreak', 'comment'].includes(c.type));
  if (stray) return null;
  const items = marks.map((mark, i) => {
    const end = marks[i + 1]?.from ?? node.contentTo!;
    const optional = optionalArgs(mark)[0];
    let from = mark.to;
    let to = end;
    while (from < to && /\s/.test(source[at + from]!)) from++;
    while (to > from && /\s/.test(source[at + to - 1]!)) to--;
    if (from === to) from = to = mark.to + (/^[ \t]/.test(source.slice(at + mark.to, at + mark.to + 1)) ? 1 : 0);
    return {
      from: at + mark.from, to: at + to, contentFrom: at + from, contentTo: at + to,
      label: optional ? { from: at + optional.contentFrom!, to: at + optional.contentTo! } : null,
    };
  });
  return { env: node.name!, from: at + node.from, to: at + node.to, contentFrom: at + node.contentFrom!, contentTo: at + node.contentTo!, items };
}

/* ---------- bibliography ---------- */

export interface BibItemView { key: string; contentFrom: number; contentTo: number }

/** The entries of a `thebibliography`; null when something other than comments precedes the first. */
export function bibliographyView(source: string, block: { contentFrom: number; contentTo: number }): BibItemView[] | null {
  const at = block.contentFrom;
  const node = environmentAt(source, at, block.contentTo);
  if (!node?.closed || node.name !== 'thebibliography') return null;
  const from = node.args?.length ? node.args[node.args.length - 1]!.to : node.contentFrom!;
  const children = node.children!.filter((c) => c.from >= from);
  const marks = children.filter((c) => c.type === 'command' && c.name === 'bibitem' && groupArgs(c).length);
  if (!marks.length || children.some((c) => c.from < marks[0]!.from && !['whitespace', 'parbreak', 'comment'].includes(c.type))) return null;
  return marks.map((mark, i) => {
    let a = at + mark.to;
    let b = at + (marks[i + 1]?.from ?? node.contentTo!);
    while (a < b && /\s/.test(source[a]!)) a++;
    while (b > a && /\s/.test(source[b - 1]!)) b--;
    return { key: argText(source.slice(at), groupArgs(mark)[0]), contentFrom: a, contentTo: b };
  });
}

/* ---------- sections ---------- */

/** Index of the last block belonging to the section at `index` (itself for other blocks). */
export function sectionEnd(list: readonly Block[], index: number): number {
  const block = list[index]!;
  if (block.kind !== 'section') return index;
  let i = index;
  while (i + 1 < list.length) {
    const next = list[i + 1]!;
    if (next.id === 'end' || (next.kind === 'section' && next.meta.level! <= block.meta.level!)) break;
    i++;
  }
  return i;
}

/** Heading numbers by block index, as the standard classes print them. */
export function sectionNumbers(list: readonly Block[]): Map<number, string> {
  const out = new Map<number, string>();
  const top = list.some((b) => b.kind === 'section' && b.meta.level === 1) ? 1 : 2;
  const count = [0, 0, 0, 0, 0, 0, 0];
  list.forEach((b, i) => {
    if (b.kind !== 'section' || b.meta.starred) return;
    const level = b.meta.level!;
    if (level < top || level > top + 2) return;
    count[level]!++;
    for (let k = level + 1; k < count.length; k++) count[k] = 0;
    out.set(i, count.slice(top, level + 1).join('.'));
  });
  return out;
}

const HEADINGS = Object.keys(SECTION_LEVELS);

export interface Heading {
  command: { from: number; to: number };
  title: { from: number; to: number };
  level: number;
  starred: boolean;
  label: { from: number; to: number; name: string } | null;
}

export function headingView(source: string, block: Block): Heading | null {
  const slice = source.slice(block.contentFrom, block.contentTo);
  const root = parse(slice).root;
  const node = root.children![0];
  if (node?.type !== 'command' || !Object.hasOwn(SECTION_LEVELS, node.name!)) return null;
  const title = groupArgs(node)[0];
  if (!title) return null;
  const at = block.contentFrom;
  let label: Heading['label'] = null;
  walk(root, (n) => {
    if (!label && n.type === 'command' && n.name === 'label') {
      const arg = groupArgs(n)[0];
      if (arg) label = { from: at + n.from, to: at + n.to, name: slice.slice(arg.contentFrom!, arg.contentTo!) };
    }
  });
  return {
    command: { from: at + node.from, to: at + node.to },
    title: { from: at + title.contentFrom!, to: at + title.contentTo! },
    level: SECTION_LEVELS[node.name!]!, starred: !!node.star, label,
  };
}

/** Changes level, numbering or label of a heading, touching only what differs. */
export function setHeading(source: string, block: Block, patch: { level?: number; starred?: boolean; label?: string | null }): TextEdit[] {
  const h = headingView(source, block);
  if (!h) return [];
  const edits: TextEdit[] = [];
  const nameEnd = source.indexOf(HEADINGS[h.level]!, h.command.from) + HEADINGS[h.level]!.length;
  if (patch.level !== undefined && patch.level !== h.level) {
    edits.push({ from: h.command.from + 1, to: nameEnd, insert: HEADINGS[patch.level]! });
  }
  if (patch.starred !== undefined && patch.starred !== h.starred) {
    edits.push(patch.starred ? { from: nameEnd, to: nameEnd, insert: '*' } : { from: nameEnd, to: source.indexOf('*', nameEnd) + 1, insert: '' });
  }
  if (patch.label !== undefined && patch.label !== (h.label?.name ?? null)) {
    if (!h.label) {
      if (patch.label) edits.push({ from: h.command.to, to: h.command.to, insert: `\\label{${patch.label}}` });
    } else if (patch.label) edits.push({ from: h.label.from, to: h.label.to, insert: `\\label{${patch.label}}` });
    else edits.push({ from: h.label.from, to: h.label.to, insert: '' });
  }
  return edits;
}

/* ---------- conversions ---------- */

const replaceContent = (b: Block, insert: string): TextEdit[] => [{ from: b.contentFrom, to: b.contentTo, insert }];
const oneLine = (s: string) => s.replace(/(^|[^\\])%[^\r\n]*/g, '$1').replace(/\s*[\r\n]+\s*/g, ' ').trim();

export function toHeading(source: string, block: Block, level: number): TextEdit[] {
  if (block.kind === 'section') return setHeading(source, block, { level });
  if (block.kind !== 'paragraph') return [];
  const text = source.slice(block.contentFrom, block.contentTo);
  return replaceContent(block, `\\${HEADINGS[level]}{${oneLine(text)}}`);
}

export function toList(source: string, block: Block, env: 'itemize' | 'enumerate'): TextEdit[] {
  if (block.kind === 'list') {
    const view = listView(source, block);
    if (!view) return [];
    const begin = `\\begin{${view.env}}`;
    const end = `\\end{${view.env}}`;
    return [
      { from: view.from, to: view.from + begin.length, insert: `\\begin{${env}}` },
      { from: view.to - end.length, to: view.to, insert: `\\end{${env}}` },
    ];
  }
  if (block.kind !== 'paragraph' && block.kind !== 'section') return [];
  const eol = detectEol(source);
  const h = block.kind === 'section' ? headingView(source, block) : null;
  const text = h ? source.slice(h.title.from, h.title.to) : source.slice(block.contentFrom, block.contentTo);
  const body = text.split(/\r\n|\r|\n/).map((l) => l.trim()).join(`${eol}    `);
  return replaceContent(block, `\\begin{${env}}${eol}  \\item ${body}${eol}\\end{${env}}`);
}

export function toParagraph(source: string, block: Block): TextEdit[] {
  if (block.kind === 'section') {
    const h = headingView(source, block);
    if (!h) return [];
    const label = h.label && h.label.from >= h.command.to ? source.slice(h.label.from, h.label.to) : '';
    return replaceContent(block, source.slice(h.title.from, h.title.to) + label);
  }
  if (block.kind !== 'list') return [];
  const view = listView(source, block);
  if (!view) return [];
  const eol = detectEol(source);
  return replaceContent(block, view.items.map((i) => source.slice(i.contentFrom, i.contentTo)).filter(Boolean).join(eol + eol));
}

/** Splits the paragraph text at `at` into two paragraphs. */
export function splitParagraph(source: string, at: number): TextEdit {
  let from = at;
  let to = at;
  while (from > 0 && (source[from - 1] === ' ' || source[from - 1] === '\t')) from--;
  while (source[to] === ' ' || source[to] === '\t') to++;
  const eol = detectEol(source);
  if (source.startsWith(eol, to)) to += eol.length;
  return { from, to, insert: eol + eol };
}

/** Joins a paragraph to the one before it. */
export function joinParagraphs(source: string, previous: Block, block: Block): TextEdit[] {
  if (previous.kind !== 'paragraph' || block.kind !== 'paragraph' || previous.meta.command || block.meta.command) return [];
  const between = source.slice(previous.contentTo, block.contentFrom);
  // a comment in between would swallow the joined text or be lost
  if (between.includes('%')) return [];
  return [{ from: previous.contentTo, to: block.contentFrom, insert: detectEol(source) }];
}

/* ---------- list items ---------- */

const indentOfLine = (source: string, at: number) => /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', at - 1) + 1, at))![0];

/** A new item after item `index`, taking the text from `splitAt` on. */
export function addItem(source: string, list: ListView, index: number, splitAt?: number): TextEdit {
  const item = list.items[index]!;
  const eol = detectEol(source);
  const indent = indentOfLine(source, item.from) || '  ';
  const at = splitAt ?? item.to;
  let from = at;
  while (from > item.contentFrom && /[ \t]/.test(source[from - 1]!)) from--;
  let to = at;
  while (to < item.contentTo && /[ \t]/.test(source[to]!)) to++;
  return { from, to, insert: `${eol}${indent}\\item ` };
}

export function removeItem(source: string, list: ListView, index: number): TextEdit {
  const item = list.items[index]!;
  if (list.items.length === 1) return { from: list.from, to: list.to, insert: '' };
  let from = item.from;
  while (from > list.contentFrom && /[ \t\r\n]/.test(source[from - 1]!)) from--;
  return { from, to: item.to, insert: '' };
}

/** Nests item `index` in a list under the item before it. */
export function indentItem(source: string, list: ListView, index: number): TextEdit[] {
  const item = list.items[index];
  const previous = list.items[index - 1];
  if (!item || !previous) return [];
  const eol = detectEol(source);
  const indent = indentOfLine(source, previous.from);
  const env = list.env === 'description' ? 'itemize' : list.env;
  const body = source.slice(item.from, item.to).split(eol).join(`${eol}  `);
  // join a list that already ends the previous item
  const end = `\\end{${env}}`;
  if (source.slice(previous.to - end.length, previous.to) === end) {
    return [{ from: previous.to - end.length, to: item.to, insert: `  ${body}${eol}${indent}  ${end}` }];
  }
  return [{
    from: previous.to, to: item.to,
    insert: `${eol}${indent}  \\begin{${env}}${eol}${indent}    ${body}${eol}${indent}  ${end}`,
  }];
}

/** Moves item `index` of the list `inner`, nested in `outer`, out to the level of `outer`. */
export function outdentItem(source: string, outer: ListView, inner: ListView, index: number): TextEdit[] {
  const item = inner.items[index];
  const parent = outer.items.find((i) => i.contentFrom <= inner.from && i.contentTo >= inner.to);
  if (!item || !parent) return [];
  const eol = detectEol(source);
  const indent = indentOfLine(source, parent.from);
  const moved = source.slice(item.from, item.to).split(`${eol}  `).join(eol);
  const before = inner.items.slice(0, index);
  const after = inner.items.slice(index + 1);
  const childIndent = indentOfLine(source, inner.from);
  const itemIndent = indentOfLine(source, item.from);
  const kept = before.length
    ? `${source.slice(inner.from, before[before.length - 1]!.to)}${eol}${childIndent}\\end{${inner.env}}${eol}${indent}` : '';
  const rest = after.length
    ? `${eol}${indent}  \\begin{${inner.env}}${eol}${itemIndent}${source.slice(after[0]!.from, after[after.length - 1]!.to)}${eol}${childIndent}\\end{${inner.env}}`
    : '';
  let from = inner.from;
  if (!before.length) while (from > parent.contentFrom && /[ \t\r\n]/.test(source[from - 1]!)) from--;
  const lead = before.length ? '' : `${eol}${indent}`;
  return [{ from, to: inner.to, insert: lead + kept + moved + rest }];
}
