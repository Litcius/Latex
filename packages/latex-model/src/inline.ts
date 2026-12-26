/**
 * The inline text of a paragraph, heading, caption or list item as a flat list of visible units,
 * each with its source range, and the inverse: minimal edits for a changed list of units.
 */
import type { SyntaxNode, TextEdit } from './types';
import { parse } from './parser';
import { applyEdits } from './edits';
import { groupArgs } from './nodes';
import { resolveColor } from './colors';

/** `color:<expression>` is the text of a `\textcolor{<expression>}`. */
export type MarkType = 'bold' | 'italic' | 'code' | 'underline' | `color:${string}`;

/** One character, or an atom: source shown as a single unbreakable chip. */
export interface InlineToken { text: string; atom: boolean; marks: MarkType[] }
export interface InlineUnit extends InlineToken {
  from: number;
  to: number;
  /** the formatting commands around the unit, outermost first (indices into `wrappers`) */
  within: number[];
}
/** `command` is what stands between the backslash and the brace of the text, such as `textbf` or `textcolor{blue}`. */
export interface Wrapper { command: string; mark: MarkType; from: number; to: number; contentFrom: number; contentTo: number }
export interface Inline {
  from: number;
  to: number;
  units: InlineUnit[];
  wrappers: Wrapper[];
  /** which `\textcolor` can be shown as coloured text */
  isColor: (expression: string) => boolean;
}

const MARKS: Record<string, MarkType> = {
  textbf: 'bold', textit: 'italic', emph: 'italic', texttt: 'code', underline: 'underline',
};
const COMMAND_FOR: Record<string, string> = { bold: 'textbf', italic: 'emph', code: 'texttt', underline: 'underline' };
const commandFor = (mark: MarkType) => (mark.startsWith('color:') ? `textcolor{${mark.slice(6)}}` : COMMAND_FOR[mark]!);
const baseColor = (expression: string) => resolveColor(expression) !== null;
const ESCAPED = new Set(['%', '&', '_', '#', '$', '{', '}']);
const NAMED: Record<string, string> = { textbackslash: '\\', textasciitilde: '~', textasciicircum: '^' };
const ACCENTS: Record<string, string> = {
  "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307',
  c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b', r: '\u030a', k: '\u0328',
};
const LIGATURES: [string, string][] = [['---', '\u2014'], ['--', '\u2013'], ['``', '\u201c'], ["''", '\u201d'], ['`', '\u2018'], ["'", '\u2019']];

const accented = (accent: string, letter: string): string | null => {
  const out = (letter + ACCENTS[accent]!).normalize('NFC');
  return out.length === 1 ? out : null;
};

/** Parses `source[from, to]`; null when it holds something that cannot be edited as inline text. */
export function parseInline(source: string, from: number, to: number, isColor: (expression: string) => boolean = baseColor): Inline | null {
  const slice = source.slice(from, to);
  const units: InlineUnit[] = [];
  const wrappers: Wrapper[] = [];
  const within: number[] = [];
  /** set after a comment: TeX ignores the line end and indentation that follow */
  let swallow = false;
  const push = (text: string, a: number, b: number, atom = false) => {
    const marks = [...new Set(within.map((w) => wrappers[w]!.mark))].sort();
    const space = !atom && text === ' ';
    swallow = false;
    if (space && units.length && !units[units.length - 1]!.atom && units[units.length - 1]!.text === ' ') return;
    units.push({ text, atom, marks, from: from + a, to: from + b, within: [...within] });
  };

  const walkNodes = (nodes: SyntaxNode[]): boolean => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (n.type === 'comment') {
        swallow = true;
      } else if (n.type === 'whitespace') {
        if (!swallow) push(' ', n.from, n.to);
        swallow = false;
      } else if (n.type === 'text') {
        for (let at = n.from; at < n.to;) {
          const ligature = LIGATURES.find(([s]) => slice.startsWith(s, at) && at + s.length <= n.to);
          const c = ligature ? ligature[1] : String.fromCodePoint(slice.codePointAt(at)!);
          const length = ligature ? ligature[0].length : c.length;
          if (c === '~') push('\u00a0', at, at + 1);
          else push(c, at, at + length, c === '&' || c === '#' || c === '^' || c === '_');
          at += length;
        }
      } else if (n.type === 'math') {
        if (!n.closed || n.delim === '$$' || n.delim === '\\[') return false;
        push(slice.slice(n.from, n.to), n.from, n.to, true);
      } else if (n.type === 'verbatim') {
        if (n.name && n.name !== 'verb' && n.name !== 'Verb') return false;
        push(slice.slice(n.from, n.to), n.from, n.to, true);
      } else if (n.type === 'group' || n.type === 'optional') {
        push(slice.slice(n.from, n.to), n.from, n.to, true);
      } else if (n.type === 'command') {
        const name = n.name!;
        const groups = groupArgs(n);
        // coloured text stays editable; what cannot be read that way is kept whole, below
        if (name === 'textcolor' && !n.star && n.args!.length === 2 && groups.length === 2 && slice[n.from + name.length + 1] === '{'
          && !within.some((w) => wrappers[w]!.mark.startsWith('color:'))) {
          const [color, g] = [groups[0]!, groups[1]!];
          const expression = slice.slice(color.contentFrom!, color.contentTo!);
          if (slice[g.from] === '{' && g.closed !== false && isColor(expression)) {
            const before = { units: units.length, wrappers: wrappers.length, depth: within.length, swallow };
            wrappers.push({
              command: slice.slice(n.from + 1, g.from), mark: `color:${expression}`,
              from: from + n.from, to: from + n.to, contentFrom: from + g.contentFrom!, contentTo: from + g.contentTo!,
            });
            within.push(wrappers.length - 1);
            swallow = false;
            const read = walkNodes(g.children!);
            within.length = before.depth;
            if (read && units.length > before.units) continue;
            units.length = before.units;
            wrappers.length = before.wrappers;
            swallow = before.swallow;
          }
        }
        const mark = Object.hasOwn(MARKS, name) ? MARKS[name] : undefined;
        if (mark && !n.star && n.args!.length === 1 && groups.length === 1 && slice[n.from + name.length + 1] === '{') {
          const g = groups[0]!;
          wrappers.push({ command: name, mark, from: from + n.from, to: from + n.to, contentFrom: from + g.contentFrom!, contentTo: from + g.contentTo! });
          within.push(wrappers.length - 1);
          swallow = false;
          if (!walkNodes(g.children!)) return false;
          within.pop();
          continue;
        }
        if (ESCAPED.has(name)) {
          push(name, n.from, n.to);
          continue;
        }
        const empty = groups.length === 1 && n.args!.length === 1 && groups[0]!.contentFrom === groups[0]!.contentTo;
        if (Object.hasOwn(NAMED, name) && empty) {
          push(NAMED[name]!, n.from, n.to);
          continue;
        }
        if (Object.hasOwn(ACCENTS, name)) {
          const group = groups[0] ?? (nodes[i + 1]?.type === 'group' && nodes[i + 1]!.from === n.to ? nodes[i + 1] : undefined);
          if (group) {
            const letter = slice.slice(group.contentFrom!, group.contentTo!);
            const c = letter.length === 1 ? accented(name, letter) : null;
            // the accent and its argument stay together also when they make no single character
            push(c ?? slice.slice(n.from, group.to), n.from, group.to, !c);
            if (!groups[0]) i++;
            continue;
          } else if (!/[a-zA-Z]/.test(name)) {
            const next = nodes[i + 1];
            const c = next?.type === 'text' && next.from === n.to ? accented(name, slice[next.from]!) : null;
            if (c) {
              push(c, n.from, next!.from + 1);
              const rest = { ...next!, from: next!.from + 1 };
              if (rest.from < rest.to) nodes = [...nodes.slice(0, i + 1), rest, ...nodes.slice(i + 2)];
              else i++;
              continue;
            }
          }
        }
        // any other command is kept whole; a bare control word also takes the space TeX swallows
        let end = n.to;
        const next = nodes[i + 1];
        if (/^[a-zA-Z]/.test(name) && !n.args!.length && next?.type === 'group' && next.from === n.to && !next.children!.length) {
          end = next.to;
          i++;
        } else if (/^[a-zA-Z]/.test(name) && !n.args!.length && next?.type === 'whitespace' && next.from === n.to) {
          end = next.to;
          i++;
        }
        push(slice.slice(n.from, end), n.from, end, true);
      } else return false; // environments, blank lines, stray braces
    }
    return true;
  };
  return walkNodes(parse(slice).root.children!) ? { from, to, units, wrappers, isColor } : null;
}

const keyOf = (t: InlineToken) => `${t.atom ? 'A' : 'C'}${t.atom ? t.text.trim() : t.text}|${[...t.marks].sort().join()}`;

/** What TeX would make of typed characters, so that writing and reading agree. */
export function normalizeTokens(tokens: readonly InlineToken[]): InlineToken[] {
  const out: InlineToken[] = [];
  for (const token of tokens) {
    let t = token;
    if (!t.atom) {
      if (t.text === "'") t = { ...t, text: '\u2019' };
      else if (t.text === '`') t = { ...t, text: '\u2018' };
      else if (t.text === '\n' || t.text === '\t') t = { ...t, text: ' ' };
      else if (t.text === '~') t = { ...t, text: '~' };
      const last = out[out.length - 1];
      if (last && !last.atom && last.marks.join() === t.marks.join()) {
        const pair = last.text + t.text;
        const joined = { '  ': ' ', '\u2019\u2019': '\u201d', '\u2018\u2018': '\u201c', '--': '\u2013', '\u2013-': '\u2014' }[pair];
        if (joined) {
          out[out.length - 1] = { ...last, text: joined };
          continue;
        }
      }
    }
    out.push(t);
  }
  return out;
}

const WRITTEN: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  '%': '\\%', '&': '\\&', _: '\\_', '#': '\\#', $: '\\$', '{': '\\{', '}': '\\}',
  '\u00a0': '~', '\u2014': '---', '\u2013': '--', '\u201c': '``', '\u201d': "''", '\u2018': '`', '\u2019': "'",
};
const written = (t: InlineToken) => (t.atom ? t.text : WRITTEN[t.text] ?? t.text);

/** Adds text to `out` without letting it run into a preceding control word or ligature. */
function append(out: string, next: string): string {
  if (/(?:^|[^\\])(?:\\\\)*\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(next)) return `${out} ${next}`;
  return out + next;
}

const sameKeys = (a: readonly InlineToken[], b: readonly InlineToken[]) =>
  a.length === b.length && a.every((t, i) => keyOf(t) === keyOf(b[i]!));

/** Whether `edits` leave exactly `wanted` in the range. */
function reads(source: string, inline: Inline, edits: TextEdit[], wanted: InlineToken[]): boolean {
  const next = applyEdits(source, edits);
  const delta = next.length - source.length;
  const parsed = parseInline(next, inline.from, inline.to + delta, inline.isColor);
  if (!parsed) return false;
  // spaces at the very ends are not significant
  const trim = (list: InlineToken[]) => {
    let a = 0;
    let b = list.length;
    while (a < b && !list[a]!.atom && list[a]!.text === ' ') a++;
    while (b > a && !list[b - 1]!.atom && list[b - 1]!.text === ' ') b--;
    return list.slice(a, b);
  };
  return sameKeys(trim(parsed.units), trim(wanted));
}

const merged = (edits: TextEdit[]): TextEdit[] => {
  const out: TextEdit[] = [];
  for (const e of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out[out.length - 1];
    if (last && e.from <= last.to) out[out.length - 1] = { from: last.from, to: Math.max(last.to, e.to), insert: last.insert + e.insert };
    else out.push(e);
  }
  return out;
};

/** Removes the changed units one by one and inserts the new ones beside a unit formatted alike. */
function spliced(source: string, inline: Inline, next: InlineToken[], p: number, s: number): TextEdit[] | null {
  const { units, wrappers } = inline;
  const removed = units.slice(p, units.length - s);
  const added = next.slice(p, next.length - s);
  const marks = added[0]?.marks.join() ?? '';
  if (added.some((t) => t.marks.join() !== marks)) return null;

  const before = units[p - 1];
  const after = units[units.length - s];
  const gone = new Set(removed);
  const emptied = wrappers.filter((_, i) => {
    const inside = units.filter((u) => u.within.includes(i));
    return inside.length > 0 && inside.every((u) => gone.has(u));
  });
  const dead = (u: InlineUnit) => emptied.find((w) => u.from >= w.from && u.to <= w.to);
  const edits: TextEdit[] = [];
  for (const w of emptied) {
    if (!emptied.some((o) => o !== w && o.from <= w.from && o.to >= w.to)) edits.push({ from: w.from, to: w.to, insert: '' });
  }
  for (const u of removed) if (!dead(u)) edits.push({ from: u.from, to: u.to, insert: '' });

  if (added.length) {
    let at: number;
    if (removed[0] && removed[0].marks.join() === marks && !dead(removed[0])) at = removed[0].from;
    else if (before && before.marks.join() === marks && !gone.has(before)) at = before.to;
    else if (after && after.marks.join() === marks) at = after.from;
    else if (!marks) at = before ? (before.within.length ? wrappers[before.within[0]!]!.to : before.to) : inline.from;
    else return null;
    // typed at the edge of a linked claim, text stays outside it
    if (!removed.length && before && after && !before.marks.length && !after.marks.length && !marks) {
      const between = source.slice(before.to, after.from);
      if (/%litcius:end:/.test(between)) at = after.from;
      else if (/%litcius:begin:/.test(between)) at = before.to;
    }
    let text = '';
    for (const t of added) text = append(text, written(t));
    if (/(?:^|[^\\])(?:\\\\)*\\[a-zA-Z]+$/.test(source.slice(Math.max(inline.from, at - 40), at)) && /^[a-zA-Z]/.test(text)) text = ` ${text}`;
    edits.push({ from: at, to: at, insert: text });
  }
  return merged(edits);
}

/* ---------- comments stay between the same words ---------- */

/*
 * A comment may mean something where it stands: the markers of a linked claim are comments. Its
 * place is told by the words around it, so it is counted in units other than spaces.
 */
interface Note {
  /** the comment with its line end and the indentation after it, as written */
  piece: string;
  from: number;
  /** words and atoms before it */
  words: number;
  /** a space stands between the word before it and the comment */
  spaced: boolean;
}

const isWord = (t: InlineToken) => t.atom || t.text !== ' ';

/** The comments of a stretch, except those inside atoms, which go with their atom. */
function notes(source: string, inline: Inline): Note[] {
  const text = source.slice(inline.from, inline.to);
  const found: SyntaxNode[] = flatten(parse(text).root).filter((n) => n.type === 'comment').sort((a, b) => a.from - b.from);
  return found.flatMap((node) => {
    const from = inline.from + node.from;
    if (inline.units.some((u) => u.atom && u.from <= from && from < u.to)) return [];
    const before = inline.units.filter((u) => u.from < from);
    const last = before[before.length - 1];
    const piece = /^[^\r\n]*(?:\r?\n[ \t]*)?/.exec(text.slice(node.from))![0];
    return [{ piece, from, words: before.filter(isWord).length, spaced: !!last && !isWord(last) }];
  });
}

/**
 * For each comment, the numbers of words that may precede it once the units read `next`. Empty for
 * a comment whose neighbours on both sides are replaced: there is no place that is surely right.
 */
function allowed(inline: Inline, next: InlineToken[], comments: Note[]): number[][] {
  const text = (t: InlineToken) => `${t.atom ? 'A' : 'C'}${t.atom ? t.text.trim() : t.text}`;
  const old = inline.units.filter(isWord).map(text);
  const now = next.filter(isWord).map(text);
  const limit = Math.min(old.length, now.length);
  let p = 0;
  while (p < limit && old[p] === now[p]) p++;
  let s = 0;
  while (s < limit && old[old.length - 1 - s] === now[now.length - 1 - s]) s++;
  // words only removed: whatever stood among them now stands where they were
  const removedOnly = p + s >= now.length;
  return comments.map((c) => [...new Set([
    ...(removedOnly && c.words > p && c.words < old.length - s ? [p] : []),
    ...(c.words <= p ? [c.words] : []),
    ...(c.words >= old.length - s ? [c.words + now.length - old.length] : []),
  ])]);
}

/** Whether every comment is still there, in order, between the same words. */
function placed(source: string, inline: Inline, edits: TextEdit[], next: InlineToken[]): boolean {
  const before = notes(source, inline);
  if (!before.length) return true;
  const out = applyEdits(source, edits);
  const parsed = parseInline(out, inline.from, inline.to + out.length - source.length, inline.isColor);
  if (!parsed) return false;
  const after = notes(out, parsed);
  const places = allowed(inline, next, before);
  return after.length === before.length
    && after.every((c, i) => c.piece.trimEnd() === before[i]!.piece.trimEnd() && places[i]!.includes(c.words));
}

/** Writes the changed stretch anew, widened to whole formatting commands. */
function rewritten(source: string, inline: Inline, next: InlineToken[], p: number, s: number): TextEdit[] | null {
  const { units, wrappers } = inline;
  const outer = (u: InlineUnit | undefined) => u?.within[0];
  let i = p;
  let j = units.length - s;
  // a change of formatting may join its neighbours' commands
  if (i > 0 && outer(units[i - 1]) !== undefined) i--;
  if (j < units.length && outer(units[j]) !== undefined) j++;
  while (i > 0 && outer(units[i - 1]) !== undefined && outer(units[i - 1]) === outer(units[i])) i--;
  while (j < units.length && outer(units[j]) !== undefined && outer(units[j]) === outer(units[j - 1])) j++;
  const start = (k: number) => (outer(units[k]) === undefined ? units[k]!.from : wrappers[outer(units[k])!]!.from);
  const end = (k: number) => (outer(units[k]) === undefined ? units[k]!.to : wrappers[outer(units[k])!]!.to);
  const from = i < units.length ? start(i) : units.length ? end(units.length - 1) : inline.from;
  const to = j > i ? end(j - 1) : from;

  const tail = next.length - units.length;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  // where in `next` each comment of the stretch belongs
  const inside = notes(source, inline);
  const places = allowed(inline, next, inside);
  const words = next.flatMap((t, k) => (isWord(t) ? [k] : []));
  const due = new Map<number, string>();
  for (let n = 0; n < inside.length; n++) {
    const note = inside[n]!;
    if (note.from < from || note.from >= to) continue;
    const count = places[n]![0];
    if (count === undefined) return null;
    const at = note.spaced ? words[count] ?? next.length : count ? words[count - 1]! + 1 : 0;
    if (at < i || at > j + tail) return null;
    due.set(at, (due.get(at) ?? '') + note.piece);
  }
  let out = '';
  const open: MarkType[] = [];
  const comment = (k: number) => {
    const piece = due.get(k);
    if (piece) out += piece;
    return piece;
  };
  for (let k = i; k < j + tail; k++) {
    const t = next[k]!;
    // where only the formatting differs, the characters keep their own spelling and line breaks
    const same = !tail && units[k] && units[k]!.atom === t.atom && units[k]!.text === t.text ? units[k] : undefined;
    const old = k < p ? units[k] : k >= next.length - s ? units[k - tail] : same;
    let keep = 0;
    while (keep < open.length && t.marks.includes(open[keep]!)) keep++;
    out += '}'.repeat(open.length - keep);
    open.length = keep;
    const noted = comment(k);
    for (const mark of t.marks) {
      if (open.includes(mark)) continue;
      const command = old?.within.map((w) => wrappers[w]!).find((w) => w.mark === mark)?.command ?? commandFor(mark);
      out += `\\${command}{`;
      open.push(mark);
    }
    // after a comment nothing can run into a control word before it
    const piece = old ? source.slice(old.from, old.to) : written(t);
    out = noted && !t.marks.length ? out + piece : append(out, piece);
  }
  out += '}'.repeat(open.length);
  comment(j + tail);
  // a comment that ends the stretch must not take the text after it into itself
  const tailing = due.get(j + tail);
  if (tailing && !/\n[ \t]*$/.test(tailing) && !/^\r?\n/.test(source.slice(to))) out += eol;
  return [{ from, to, insert: out }];
}

function flatten(root: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    out.push(n);
    for (let i = (n.children?.length ?? 0) - 1; i >= 0; i--) stack.push(n.children![i]!);
  }
  return out;
}

/** Narrows an edit to the characters that differ. */
function narrowed(source: string, e: TextEdit): TextEdit {
  const old = source.slice(e.from, e.to);
  let a = 0;
  while (a < old.length && a < e.insert.length && old[a] === e.insert[a]) a++;
  let b = 0;
  while (b < old.length - a && b < e.insert.length - a && old[old.length - 1 - b] === e.insert[e.insert.length - 1 - b]) b++;
  return { from: e.from + a, to: e.to - b, insert: e.insert.slice(a, e.insert.length - b) };
}

/**
 * Edits turning the text read as `inline` into `tokens`, touching only what changed.
 * Null when no edit can be shown to read back as `tokens`; nothing should then be written.
 */
export function writeInline(source: string, inline: Inline, tokens: readonly InlineToken[]): TextEdit[] | null {
  const next = normalizeTokens(tokens);
  const { units } = inline;
  const limit = Math.min(units.length, next.length);
  let p = 0;
  while (p < limit && keyOf(units[p]!) === keyOf(next[p]!)) p++;
  let s = 0;
  while (s < limit - p && keyOf(units[units.length - 1 - s]!) === keyOf(next[next.length - 1 - s]!)) s++;
  if (p === units.length && p === next.length) return [];
  for (const strategy of [spliced, rewritten]) {
    const edits = strategy(source, inline, next, p, s)?.map((e) => narrowed(source, e)).filter((e) => e.from !== e.to || e.insert);
    if (edits && reads(source, inline, edits, next) && placed(source, inline, edits, next)) return edits;
  }
  return null;
}
