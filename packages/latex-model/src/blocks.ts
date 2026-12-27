import type { Block, BlockKind, BlockMeta, SyntaxNode, SyntaxTree, TextEdit } from './types';
import { parse } from './parser';
import { detectEol } from './edits';
import { SECTION_LEVELS, EQUATION_ENVS, argText, groupArgs, followingLabel, findFirst } from './nodes';

const LIST_ENVS = new Set(['itemize', 'enumerate', 'description']);
const CODE_ENVS = new Set(['verbatim', 'verbatim*', 'Verbatim', 'Verbatim*', 'BVerbatim', 'LVerbatim', 'lstlisting', 'minted']);
const TABLE_ENVS = new Set(['table', 'table*', 'tabular', 'tabular*', 'tabularx', 'longtable']);

/** Commands that print something of their own where a paragraph would begin. */
const OWN_BLOCK = new Set(['maketitle', 'tableofcontents', 'listoffigures', 'listoftables', 'newpage', 'clearpage', 'cleardoublepage', 'appendix', 'printbibliography']);

interface Segment {
  kind: BlockKind;
  from: number;
  contentFrom: number;
  contentTo: number;
  meta: BlockMeta;
  reason?: string;
}

const startsLine = (source: string, at: number): boolean => {
  let i = at - 1;
  while (i >= 0 && (source[i] === ' ' || source[i] === '\t')) i--;
  return i < 0 || source[i] === '\n' || source[i] === '\r';
};
const hasNewline = (s: string) => /[\r\n]/.test(s);
const hasBlankLine = (s: string) => /(?:\r\n|\r(?!\n)|\n)[ \t]*[\r\n]/.test(s);

function classify(source: string, node: SyntaxNode): Omit<Segment, 'from' | 'contentFrom' | 'contentTo'> | null {
  if (node.type === 'math') {
    if (node.delim !== '$$' && node.delim !== '\\[') return null;
    return node.closed ? { kind: 'equation', meta: {} } : { kind: 'raw', meta: {}, reason: 'unterminated math' };
  }
  if (node.type === 'verbatim') {
    if (node.name === 'verb' || node.name === 'Verb' || !node.name) return null;
    if (!node.closed) return { kind: 'raw', meta: { env: node.name }, reason: 'unterminated environment' };
    if (node.name === 'comment') return { kind: 'comment', meta: { env: node.name } };
    return { kind: CODE_ENVS.has(node.name) ? 'code' : 'environment', meta: { env: node.name } };
  }
  if (node.type !== 'environment') return null;
  const env = node.name!;
  if (!node.closed) return { kind: 'raw', meta: { env }, reason: 'unterminated environment' };
  const label = findFirst(node, (n) => n.type === 'command' && n.name === 'label');
  const meta: BlockMeta = { env, label: label ? argText(source, groupArgs(label)[0]) : null };
  let kind: BlockKind = 'environment';
  if (LIST_ENVS.has(env)) kind = 'list';
  else if (EQUATION_ENVS.has(env)) kind = 'equation';
  else if (TABLE_ENVS.has(env)) kind = 'table';
  else if (env === 'figure' || env === 'figure*') kind = 'figure';
  else if (env === 'center') {
    const inner = node.children!.filter((c) => c.type !== 'whitespace' && c.type !== 'comment' && c.type !== 'parbreak');
    if (inner.length === 1) {
      if (inner[0]!.type === 'environment' && TABLE_ENVS.has(inner[0]!.name!)) kind = 'table';
      else if (inner[0]!.name === 'includegraphics') kind = 'figure';
    }
  }
  return { kind, meta };
}

function segment(source: string, nodes: SyntaxNode[]): Segment[] {
  const out: Segment[] = [];
  let paragraph: Segment | null = null;
  /** comment lines waiting to be attached to the next block */
  let pending: { from: number; to: number } | null = null;
  const closeParagraph = () => {
    if (paragraph) out.push(paragraph);
    paragraph = null;
  };
  const flushComments = () => {
    if (pending) out.push({ kind: 'comment', from: pending.from, contentFrom: pending.from, contentTo: pending.to, meta: {} });
    pending = null;
  };

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (node.type === 'whitespace') continue;
    if (node.type === 'parbreak') {
      closeParagraph();
      flushComments();
      continue;
    }
    if (node.type === 'comment') {
      if (paragraph) paragraph.contentTo = node.to;
      else if (pending) pending.to = node.to;
      else {
        const last = out[out.length - 1];
        if (last && !startsLine(source, node.from) && !hasNewline(source.slice(last.contentTo, node.from))) {
          last.contentTo = node.to;
        } else pending = { from: node.from, to: node.to };
      }
      continue;
    }
    const from: number = pending ? pending.from : node.from;
    if (node.type === 'command' && Object.hasOwn(SECTION_LEVELS, node.name!) && groupArgs(node).length) {
      closeParagraph();
      pending = null;
      const title = groupArgs(node)[0]!;
      let label = findFirst(title, (n) => n.type === 'command' && n.name === 'label');
      let contentTo = node.to;
      const after = label ? null : followingLabel(nodes, i);
      if (after) {
        label = after;
        contentTo = after.to;
        i = nodes.indexOf(after, i + 1);
      }
      out.push({
        kind: 'section', from, contentFrom: node.from, contentTo,
        meta: {
          level: SECTION_LEVELS[node.name!]!,
          title: source.slice(title.contentFrom!, title.contentTo!).replace(/\s+/g, ' ').trim(),
          starred: !!node.star,
          label: label ? argText(source, groupArgs(label)[0]) : null,
        },
      });
      continue;
    }
    // only where blank space or a comment follows: typing before what comes next must not lengthen the command
    if (!paragraph && node.type === 'command' && OWN_BLOCK.has(node.name!) && startsLine(source, node.from)
      && /^(?:[\s%]|$)/.test(source.slice(node.to, node.to + 1))) {
      pending = null;
      out.push({ kind: 'paragraph', from, contentFrom: node.from, contentTo: node.to, meta: { command: node.name! } });
      continue;
    }
    const classified = startsLine(source, node.from) ? classify(source, node) : null;
    if (classified) {
      closeParagraph();
      pending = null;
      out.push({ ...classified, from, contentFrom: node.from, contentTo: node.to });
      continue;
    }
    if (!paragraph) {
      paragraph = { kind: 'paragraph', from, contentFrom: node.from, contentTo: node.to, meta: {} };
      pending = null;
    } else paragraph.contentTo = node.to;
    if (node.type === 'error') paragraph.reason = 'unbalanced braces or environments';
  }
  closeParagraph();
  flushComments();
  return out;
}

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Turns segments into blocks covering `[from, to)`. */
function assemble(source: string, segments: Segment[], from: number, to: number): Block[] {
  const seen = new Map<string, number>();
  return segments.map((s, i) => {
    const key = `${s.kind}-${hash(source.slice(s.contentFrom, s.contentTo))}`;
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    const block: Block = {
      id: `${key}-${count}`,
      kind: s.kind,
      from: i === 0 ? from : s.from,
      to: segments[i + 1]?.from ?? to,
      contentFrom: s.contentFrom,
      contentTo: s.contentTo,
      meta: s.meta,
      editable: s.kind !== 'raw' && !s.reason,
    };
    if (s.reason) block.reason = s.reason;
    return block;
  });
}

/** The blocks made of sibling nodes, such as the content of an environment or list item. */
export const blocksOfNodes = (source: string, nodes: SyntaxNode[], from: number, to: number): Block[] =>
  assemble(source, segment(source, nodes), from, to);

/** Ordered blocks covering the source exactly: preamble, document body, end of document. */
export function blocks(input: string | SyntaxTree): Block[] {
  const tree = typeof input === 'string' ? parse(input) : input;
  const { source } = tree;
  if (!source) return [];
  const doc = tree.root.children!.find((n) => n.type === 'environment' && n.name === 'document');
  const bodyFrom = doc ? doc.contentFrom! : 0;
  const bodyTo = doc ? doc.contentTo! : source.length;
  const segments = segment(source, doc ? doc.children!.filter((n) => n.from >= bodyFrom) : tree.root.children!);
  const out: Block[] = [];
  const firstFrom = segments[0]?.from ?? bodyTo;
  if (doc) {
    out.push({
      id: 'preamble', kind: 'preamble', from: 0, to: firstFrom, contentFrom: 0, contentTo: bodyFrom, meta: {},
      editable: false, reason: 'preamble',
    });
  } else if (!segments.length) {
    return [{
      id: 'blank', kind: 'raw', from: 0, to: source.length, contentFrom: 0, contentTo: 0, meta: {}, editable: false,
      reason: 'blank document',
    }];
  }
  out.push(...assemble(source, segments, doc ? firstFrom : 0, bodyTo));
  if (bodyTo < source.length) {
    out.push({
      id: 'end', kind: 'raw', from: bodyTo, to: source.length, contentFrom: bodyTo, contentTo: source.length, meta: {},
      editable: false, reason: 'end of document',
    });
  }
  return out;
}

/* ---------- block operations ---------- */

const isFixed = (b: Block) => b.id === 'preamble' || b.id === 'end' || b.id === 'blank';

interface Layout { all: Block[]; movable: Block[]; offset: number; eol: string }
function layout(source: string): Layout {
  const all = blocks(source);
  return { all, movable: all.filter((b) => !isFixed(b)), offset: all[0]?.id === 'preamble' ? 1 : 0, eol: detectEol(source) };
}

function locate(l: Layout, block: string | number): number {
  const b = typeof block === 'number' ? l.all[block] : l.all.find((x) => x.id === block);
  const at = b ? l.movable.indexOf(b) : -1;
  if (at < 0) throw new RangeError(`not a movable block: ${block}`);
  return at;
}

/** Edit inserting `chunk` so that it becomes `list[at]`, keeping blank lines around it. */
function insertion(source: string, l: Layout, list: Block[], at: number, chunk: string, sep: string): TextEdit {
  const { eol } = l;
  const next = list[at];
  const prev = list[at - 1];
  /** blank space needed so that a blank line separates `gap` + result */
  const pad = (gap: string) => (hasBlankLine(gap) ? '' : hasNewline(gap) ? eol : eol + eol);
  if (next) {
    const i = l.all.indexOf(next);
    const before = l.all[i - 1];
    const gap = before ? source.slice(before.contentTo, next.from) : '';
    const lead = next.from === 0 ? '' : pad(gap);
    return { from: next.from, to: next.from, insert: lead + chunk + sep };
  }
  if (prev) {
    const rest = source.slice(prev.contentTo);
    return { from: prev.contentTo, to: prev.contentTo, insert: sep + chunk + (rest && !/^[ \t]*[\r\n]/.test(rest) ? eol : '') };
  }
  // empty body
  const end = l.all.find((b) => b.id === 'end');
  const pos = end ? end.from : source.length;
  const lead = pos === 0 || /[\r\n]$/.test(source.slice(0, pos)) ? '' : eol;
  return { from: pos, to: pos, insert: lead + chunk + eol };
}

/** Edit removing `list[at]` together with one separator. */
function removal(source: string, l: Layout, at: number): TextEdit {
  const list = l.movable;
  const b = list[at]!;
  const prev = list[at - 1];
  const next = list[at + 1];
  if (next) {
    if (prev && prev.kind === 'paragraph' && next.kind === 'paragraph'
      && !hasBlankLine(source.slice(prev.contentTo, b.from)) && hasBlankLine(source.slice(b.contentTo, next.from))) {
      return { from: prev.contentTo, to: b.contentTo, insert: '' };
    }
    return { from: b.from, to: next.from, insert: '' };
  }
  if (prev) {
    const rest = source.slice(b.contentTo);
    const glued = rest !== '' && !/^[ \t]*[\r\n]/.test(rest);
    return { from: prev.contentTo, to: b.contentTo, insert: glued ? l.eol : '' };
  }
  return { from: b.from, to: b.to, insert: '' };
}

const separatorFor = (source: string, l: Layout, b: Block): string => {
  const gap = source.slice(b.contentTo, b.to);
  return /^\s*$/.test(gap) && hasBlankLine(gap) ? gap : l.eol + l.eol;
};

/** Moves a block so that it ends up at position `toIndex` of the block list. */
export function moveBlock(source: string, block: string | number, toIndex: number): TextEdit[] {
  const l = layout(source);
  const at = locate(l, block) + l.offset;
  return moveBlockRange(source, at, at, toIndex);
}

/**
 * Moves the blocks `first`..`last` (indices into `blocks(source)`), such as a section with its
 * contents, so that the first of them ends up at `toIndex` of the resulting list.
 */
export function moveBlockRange(source: string, first: number, last: number, toIndex: number): TextEdit[] {
  const l = layout(source);
  const at = locate(l, first);
  const end = locate(l, last);
  const count = end - at + 1;
  const target = Math.max(0, Math.min(l.movable.length - count, toIndex - l.offset));
  if (target === at) return [];
  const b = l.movable[at]!;
  const tail = l.movable[end]!;
  const range: Block = { ...b, to: tail.to, contentTo: tail.contentTo, kind: tail.kind };
  const joined: Layout = { ...l, movable: [...l.movable.slice(0, at), range, ...l.movable.slice(end + 1)] };
  const rest = joined.movable.filter((x) => x !== range);
  const chunk = source.slice(range.from, range.contentTo);
  const edits = [removal(source, joined, at), insertion(source, l, rest, target, chunk, separatorFor(source, l, tail))];
  return edits.sort((x, y) => x.from - y.from || x.to - y.to);
}

export function duplicateBlock(source: string, block: string | number): TextEdit[] {
  const l = layout(source);
  const at = locate(l, block);
  const b = l.movable[at]!;
  const rest = source.slice(b.contentTo);
  const glued = rest !== '' && !/^[ \t]*[\r\n]/.test(rest);
  return [{ from: b.contentTo, to: b.contentTo, insert: l.eol + l.eol + source.slice(b.from, b.contentTo) + (glued ? l.eol : '') }];
}

export function deleteBlock(source: string, block: string | number): TextEdit[] {
  const l = layout(source);
  return [removal(source, l, locate(l, block))];
}

/** Inserts `latex` as a new block at position `atIndex` of the block list. */
export function insertBlock(source: string, atIndex: number, latex: string): TextEdit[] {
  const l = layout(source);
  const chunk = latex.replace(/^(?:[ \t]*(?:\r\n|\r|\n))+|\s+$/g, '').replace(/\r\n|\r|\n/g, l.eol);
  if (!chunk) return [];
  const at = Math.max(0, Math.min(l.movable.length, atIndex - l.offset));
  return [insertion(source, l, l.movable, at, chunk, l.eol + l.eol)];
}

