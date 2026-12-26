/**
 * Numbers as LaTeX would print them, read from the source, for Visual mode. Only the standard
 * counting of the common classes is modelled. Anything else makes the document `reliable: false`,
 * and then no number is made up: the ones of the last build (`parseAux`) are used where they exist.
 */
import type { Block, SyntaxNode } from './types';
import { parse } from './parser';
import { argText, DEFINITION_COMMANDS, EQUATION_ENVS, groupArgs, optionalArgs, SECTION_LEVELS } from './nodes';
import { BASE_COLORS, type Colors, definedColor, type Rgb, resolveColor } from './colors';

export type RefKind = 'equation' | 'section' | 'figure' | 'table' | 'other';
export interface Label {
  /** what `\ref` prints; null when the source does not say */
  number: string | null;
  kind: RefKind;
  /** `section`, `chapter`, `subsection`, … */
  level?: string;
}

/* ---------- equations ---------- */

export interface DisplayRow {
  /** the row split at its alignment points, without labels and numbering commands */
  cells: string[];
  /** `\intertext` before the row */
  text: string | null;
  label: string[];
  /** `\tag{..}`; `plain` for `\tag*` */
  tag: { text: string; plain: boolean } | null;
  /** takes the next equation number */
  step: boolean;
}

export interface DisplayEquation { env: string; starred: boolean; rows: DisplayRow[] }

/** Rows are numbered one by one. */
const BY_ROW = new Set(['align', 'gather', 'alignat', 'eqnarray', 'flalign']);

const isCommand = (n: SyntaxNode, name: string) => n.type === 'command' && n.name === name;

const equationNode = (n: SyntaxNode) =>
  (n.type === 'math' && (n.delim === '$$' || n.delim === '\\[')) || (n.type === 'environment' && EQUATION_ENVS.has(n.name!));

/** All nodes below `node`, in document order. */
function each(node: SyntaxNode, visit: (n: SyntaxNode) => void): void {
  for (const child of node.children ?? []) {
    visit(child);
    each(child, visit);
  }
}

function readEquation(source: string, node: SyntaxNode): DisplayEquation {
  const environment = node.type === 'environment';
  const name = environment ? node.name! : '';
  const env = name.replace('*', '');
  const starred = name.endsWith('*');
  const numbered = environment && !starred && env !== 'displaymath';
  const byRow = BY_ROW.has(env);
  const columns = env === 'alignat' ? groupArgs(node)[0] : undefined;
  const from = columns ? columns.to : node.contentFrom!;
  const to = node.contentTo!;
  const children = node.children!.filter((c) => c.from >= from && c.to <= to);
  // `multline` has lines but one number; in the others `\\` belongs to an inner environment or ends a row
  const breaks = byRow || env === 'multline' ? children.filter((c) => isCommand(c, '\\')) : [];
  const starts = [from, ...breaks.map((b) => b.to)];
  const ends = [...breaks.map((b) => b.from), to];

  const rows = starts.map((start, i): DisplayRow => {
    const end = ends[i]!;
    const row: DisplayRow = { cells: [], text: null, label: [], tag: null, step: numbered };
    const removed: { from: number; to: number }[] = [];
    const splits: number[] = [];
    for (const child of children) {
      if (child.from < start || child.to > end) continue;
      if (child.type === 'text') {
        for (let at = child.from; at < child.to; at++) if (source[at] === '&') splits.push(at);
      } else if (isCommand(child, 'intertext') || isCommand(child, 'shortintertext')) {
        row.text = argText(source, groupArgs(child)[0]);
        removed.push(child);
      }
    }
    // also inside `split` and the like
    each({ ...node, children: children.filter((c) => c.from >= start && c.to <= end) }, (n) => {
      if (isCommand(n, 'label') && groupArgs(n).length) row.label.push(argText(source, groupArgs(n)[0]));
      else if (isCommand(n, 'tag') && groupArgs(n).length) row.tag = { text: argText(source, groupArgs(n)[0]), plain: !!n.star };
      else if (isCommand(n, 'nonumber') || isCommand(n, 'notag')) row.step = false;
      else return;
      removed.push(n);
    });
    removed.sort((a, b) => a.from - b.from);
    const bounds = [start, ...splits.map((s) => s + 1)];
    row.cells = bounds.map((a, k) => {
      const b = splits[k] ?? end;
      let cell = '';
      let at = a;
      for (const r of removed) {
        if (r.to <= a || r.from >= b) continue;
        cell += source.slice(at, r.from);
        at = r.to;
      }
      return (cell + source.slice(Math.min(at, b), b)).trim();
    });
    if (row.tag) row.step = false;
    return row;
  });

  if (env === 'multline' && rows.length > 1) {
    // one number for the whole display, shown beside its last line
    const last = rows[rows.length - 1]!;
    last.label = rows.flatMap((r) => r.label);
    last.tag = rows.find((r) => r.tag)?.tag ?? null;
    last.step = !last.tag && numbered && rows.every((r) => r.step || r.tag);
    for (const r of rows.slice(0, -1)) Object.assign(r, { label: [], tag: null, step: false });
  }
  return { env, starred, rows };
}

/** The rows of the first display equation in `text`, or null. */
export function displayEquation(text: string): DisplayEquation | null {
  const node = parse(text).root.children!.find(equationNode);
  return node?.closed ? readEquation(text, node) : null;
}

/* ---------- what one block contributes ---------- */

type Event =
  | { type: 'open'; unknown?: boolean }
  | { type: 'close' }
  | { type: 'section'; level: number; starred: boolean }
  | { type: 'appendix' }
  | { type: 'unknown' }
  | { type: 'equation'; at: number; equation: DisplayEquation }
  | { type: 'subequations' }
  | { type: 'endsubequations' }
  | { type: 'caption'; at: number; float: 'figure' | 'table' }
  | { type: 'label'; name: string }
  | { type: 'bibitem'; key: string; own: string | null }
  | { type: 'color'; name: string; model: string | null; value: string }
  | { type: 'input'; path: string }
  | { type: 'unreliable' };

const COUNTERS = /^(?:equation|part|chapter|section|subsection|subsubsection|figure|table)$/;
/** Environments that count nothing. */
const HARMLESS = /^(?:document|abstract|center|flushleft|flushright|quote|quotation|verse|minipage|itemize|enumerate|description|thebibliography|multicols|tabular\*?|tabularx|array|tikzpicture|axis|scope|picture)$/;
const FLOATS: Record<string, 'figure' | 'table'> = {
  figure: 'figure', 'figure*': 'figure', table: 'table', 'table*': 'table', longtable: 'table',
  sidewaysfigure: 'figure', sidewaystable: 'table', wrapfigure: 'figure', wraptable: 'table',
};

function scan(text: string): Event[] {
  const out: Event[] = [];
  const walk = (nodes: SyntaxNode[], float: 'figure' | 'table' | null, sub: boolean) => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (equationNode(n) && n.closed) {
        const equation = readEquation(text, n);
        out.push({ type: 'equation', at: n.from, equation });
      } else if (n.type === 'environment') {
        const name = n.name!;
        const inner = n.children!.filter((c) => c.from >= n.contentFrom!);
        if (name === 'subequations') {
          out.push({ type: 'subequations' });
          walk(inner, float, sub);
          out.push({ type: 'endsubequations' });
          continue;
        }
        // other packages' equations count in their own ways
        if (/eqn|math|empheq|^d(group|array)/i.test(name) && name !== 'math') out.push({ type: 'unreliable' });
        const kind = Object.hasOwn(FLOATS, name) ? FLOATS[name]! : null;
        const subfloat = /^sub(figure|table)$/.test(name);
        out.push({ type: 'open', unknown: !kind && !HARMLESS.test(name) });
        walk(name === 'longtable' ? n.children! : inner, kind ?? float, sub || subfloat);
        out.push({ type: 'close' });
      } else if (n.type === 'group' || n.type === 'optional') {
        walk(n.children ?? [], float, sub);
      } else if (n.type === 'command') {
        const name = n.name!;
        const groups = groupArgs(n);
        const arg = (k: number) => argText(text, groups[k]);
        if (DEFINITION_COMMANDS.has(name)) continue;
        if (name === 'def' || name === 'gdef') {
          while (i + 1 < nodes.length && nodes[i + 1]!.type !== 'group') i++;
          i++;
          continue;
        }
        if (Object.hasOwn(SECTION_LEVELS, name) && groups.length) out.push({ type: 'section', level: SECTION_LEVELS[name]!, starred: !!n.star });
        else if (name === 'appendix') out.push({ type: 'appendix' });
        else if (name === 'caption' && !n.star && float && !sub) out.push({ type: 'caption', at: n.from, float });
        else if (name === 'captionof' && !n.star) out.push({ type: 'caption', at: n.from, float: arg(0) === 'table' ? 'table' : 'figure' });
        else if (name === 'label' && groups.length) out.push({ type: 'label', name: arg(0) });
        else if (name === 'item' || name === 'subfloat' || name === 'subcaptionbox') out.push({ type: 'unknown' });
        else if (name === 'bibitem' && groups.length) {
          const own = optionalArgs(n)[0];
          out.push({ type: 'bibitem', key: arg(0), own: own ? argText(text, own) : null });
          continue;
        } else if (name === 'definecolor' && groups.length === 3) {
          out.push({ type: 'color', name: arg(0), model: arg(1), value: arg(2) });
        } else if (name === 'colorlet' && groups.length === 2) out.push({ type: 'color', name: arg(0), model: null, value: arg(1) });
        else if ((/^(setcounter|addtocounter|stepcounter)$/.test(name) && COUNTERS.test(arg(0))) || name === 'refstepcounter'
          || /^(subfile|import|subimport|iffalse|numberwithin|counterwithin|counterwithout)$/.test(name)) {
          out.push({ type: 'unreliable' });
        }
        if (name === 'input' || name === 'include') out.push({ type: 'input', path: arg(0) });
        if (name === 'footnote') {
          out.push({ type: 'open', unknown: true });
          walk(n.args ?? [], float, sub);
          out.push({ type: 'close' });
        } else if (n.args?.length) walk(n.args, float, sub);
      }
    }
  };
  walk(parse(text).root.children!, null, false);
  return out;
}

interface Preamble {
  reliable: boolean;
  chapters: boolean;
  depth: number;
  within: Partial<Record<'equation' | 'figure' | 'table', number>>;
  colors: Extract<Event, { type: 'color' }>[];
  /** citations are printed as `[1]` */
  numericCites: boolean;
}

const FLAT = /^(?:article|extarticle|scrartcl|amsart|amsproc|elsarticle|llncs|ltjsarticle)$/;
const CHAPTERED = /^(?:report|book|extreport|extbook|scrreprt|scrbook|amsbook)$/;

function readPreamble(source: string): Preamble {
  const text = source.replace(/(\\[\s\S])|%[^\r\n]*/g, (m, escaped: string | undefined) => (escaped ? m : ''));
  const cls = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(text)?.[1]?.trim() ?? '';
  const chapters = CHAPTERED.test(cls);
  const within: Preamble['within'] = chapters ? { equation: 1, figure: 1, table: 1 } : {};
  for (const m of text.matchAll(/\\(numberwithin|counterwithin|counterwithout)\*?\s*\{(equation|figure|table)\}\s*\{(chapter|section|subsection)\}/g)) {
    if (m[1] === 'counterwithout') delete within[m[2] as 'equation'];
    else within[m[2] as 'equation'] = SECTION_LEVELS[m[3]!]!;
  }
  const defines = /\\(?:(?:re)?newcommand|providecommand|def|newenvironment|renewenvironment)\b[^\n]*(?:\\(?:begin|end)\{(?:equation|align|gather|multline|figure|table)|\\(?:section|subsection|chapter|caption|refstepcounter)\b)/;
  const redefines = /\\(?:renewcommand|def)\*?\s*\{?\\the(?:equation|section|subsection|chapter|figure|table)\b/;
  const depth = /\\setcounter\{secnumdepth\}\{(-?\d+)\}/.exec(text)?.[1];
  const natbib = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{[^}]*\bnatbib\b[^}]*\}/.exec(text);
  const colors: Preamble['colors'] = [];
  for (const m of text.matchAll(/\\definecolor\s*\{([^{}]*)\}\s*\{([^{}]*)\}\s*\{([^{}]*)\}|\\colorlet\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g)) {
    colors.push(m[1] !== undefined ? { type: 'color', name: m[1].trim(), model: m[2]!.trim(), value: m[3]! }
      : { type: 'color', name: m[4]!.trim(), model: null, value: m[5]! });
  }
  return {
    reliable: (chapters || FLAT.test(cls)) && !defines.test(text) && !redefines.test(text),
    chapters,
    depth: depth !== undefined ? Number(depth) : chapters ? 2 : 3,
    within,
    colors,
    numericCites: !/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:biblatex|apacite|harvard|chicago|authordate\d*|achicago)\b/.test(text)
      && (!natbib || /numbers|super/.test(natbib[1] ?? '') || /\\setcitestyle\{numbers|\\citestyle\{(?:nature|ieee)|\\bibpunct[^\n]*\{n\}/.test(text)),
  };
}

/* ---------- the document ---------- */

export interface Numbering {
  /** false: a number not taken from a `\tag` would be a guess */
  reliable: boolean;
  /** by the source offset of the equation: what stands beside each of its rows */
  equations: ReadonlyMap<number, (string | null)[]>;
  /** by the source offset of the `\caption` */
  captions: ReadonlyMap<number, string>;
  labels: ReadonlyMap<string, Label>;
  /** `\bibitem` keys of this document and what `\cite` prints for them */
  bibitems: ReadonlyMap<string, string>;
  numericCites: boolean;
  colors: Colors;
}

const scanned = new Map<string, Event[]>();
const preambles = new Map<string, Preamble>();
function remember<T>(cache: Map<string, T>, text: string, make: (t: string) => T): T {
  let found = cache.get(text);
  if (found === undefined) {
    if (cache.size > 20_000) cache.clear();
    cache.set(text, (found = make(text)));
  }
  return found;
}

/** An included file that counts nothing: words, macros, or the inside of a picture. */
const inert = (text: string | undefined) =>
  text !== undefined && remember(scanned, text, scan).every((e) => /^(open|close|unknown|label|color)$/.test(e.type));

/** `read` gives the text of an `\input` file by the name written, when it is at hand. */
export function numberDocument(source: string, blocks: readonly Block[], read?: (name: string) => string | undefined): Numbering {
  const head = blocks[0]?.id === 'preamble' ? blocks[0] : null;
  const preamble = remember(preambles, head ? source.slice(0, head.contentTo) : '', readPreamble);
  const events = blocks.map((b) => (b.id === 'preamble' || b.id === 'end' ? null : remember(scanned, source.slice(b.from, b.to), scan)));
  const reliable = !!head && preamble.reliable
    && !events.some((list) => list?.some((e) => e.type === 'unreliable' || (e.type === 'input' && !inert(read?.(e.path)))));

  const equations = new Map<number, (string | null)[]>();
  const captions = new Map<number, string>();
  const labels = new Map<string, Label>();
  const bibitems = new Map<string, string>();
  const colors = new Map<string, Rgb>(BASE_COLORS);
  const define = (c: Preamble['colors'][number]) => {
    const rgb = c.model === null ? resolveColor(c.value, colors) : definedColor(c.model, c.value);
    if (rgb) colors.set(c.name, rgb);
    else colors.delete(c.name);
  };
  preamble.colors.forEach(define);

  const section = [0, 0, 0, 0, 0, 0, 0];
  const counter = { equation: 0, figure: 0, table: 0 };
  let bibliography = 0;
  let appendix = false;
  const top = preamble.chapters ? 1 : 2;
  const sectionNumber = (level: number) => {
    const parts = section.slice(top, level + 1).map(String);
    if (appendix && parts.length) parts[0] = String.fromCharCode(64 + Math.max(1, section[top]!));
    return parts.join('.');
  };
  /** the next value of a counter, with the number of the chapter or section it is counted within */
  const next = (name: keyof typeof counter) => {
    const value = ++counter[name];
    const level = preamble.within[name];
    if (level === undefined) return String(value);
    // the standard book classes leave out a chapter number that is still zero
    if (preamble.chapters && level === 1 && !section[1]) return String(value);
    return `${sectionNumber(level) || '0'}.${value}`;
  };

  let current: Label = { number: null, kind: 'other' };
  const saved: Label[] = [];
  let sub: { parent: string; count: number } | null = null;

  blocks.forEach((block, i) => {
    for (const e of events[i] ?? []) {
      switch (e.type) {
        case 'open':
          saved.push(current);
          if (e.unknown) current = { number: null, kind: 'other' };
          break;
        case 'close': current = saved.pop() ?? current; break;
        case 'unknown': current = { number: null, kind: 'other' }; break;
        case 'appendix': appendix = true; section[top] = 0; break;
        case 'section': {
          if (e.starred || e.level < 1) break;
          if (e.level - 1 > preamble.depth) break;
          section[e.level]!++;
          for (let k = e.level + 1; k < section.length; k++) section[k] = 0;
          for (const name of ['equation', 'figure', 'table'] as const) if (preamble.within[name] !== undefined && e.level <= preamble.within[name]) counter[name] = 0;
          current = { number: sectionNumber(e.level), kind: 'section', level: Object.keys(SECTION_LEVELS)[e.level]! };
          break;
        }
        case 'subequations':
          saved.push(current);
          sub = { parent: next('equation'), count: 0 };
          current = { number: sub.parent, kind: 'equation' };
          break;
        case 'endsubequations':
          sub = null;
          current = saved.pop() ?? current;
          break;
        case 'equation': {
          const numbers = e.equation.rows.map((row) => {
            let number: string | null = null;
            let shown: string | null = null;
            if (row.tag) {
              number = row.tag.text;
              shown = row.tag.plain ? number : `(${number})`;
            } else if (row.step) {
              const value = sub ? `${sub.parent}${String.fromCharCode(97 + sub.count++)}` : next('equation');
              if (reliable) {
                number = value;
                shown = `(${value})`;
              }
            }
            for (const name of row.label) if (!labels.has(name)) labels.set(name, { number, kind: 'equation' });
            return shown;
          });
          equations.set(block.from + e.at, numbers);
          break;
        }
        case 'caption': {
          const value = next(e.float);
          current = { number: value, kind: e.float };
          if (reliable) captions.set(block.from + e.at, value);
          break;
        }
        case 'label':
          if (!labels.has(e.name)) labels.set(e.name, reliable ? current : { ...current, number: null });
          break;
        case 'bibitem': bibitems.set(e.key, e.own ?? String(++bibliography)); break;
        case 'color': define(e); break;
        case 'input':
        case 'unreliable': break;
      }
    }
  });
  return { reliable, equations, captions, labels, bibitems, numericCites: preamble.numericCites, colors };
}

/* ---------- the last build ---------- */

export interface AuxData {
  labels: ReadonlyMap<string, { number: string | null; page: string | null; kind: RefKind | null }>;
  cites: ReadonlyMap<string, string>;
}

/** The brace group starting at `at`, without its braces, and where it ends. */
function group(text: string, at: number): [string, number] | null {
  if (text[at] !== '{') return null;
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return [text.slice(at + 1, i), i + 1];
  }
  return null;
}

const plain = (s: string): string | null => {
  const out = s.replace(/\\(?:textup|relax|normalfont)\s*/g, '').replace(/[{}]/g, '').trim();
  return out && !out.includes('\\') ? out : null;
};

const kindOf = (name: string): RefKind | null => (/^(sub)?equation$|^AMS$/.test(name) ? 'equation'
  : /^(sub)*section$|^chapter$|^appendix$/.test(name) ? 'section' : name === 'figure' || name === 'table' ? name : null);

export function parseAux(text: string): AuxData {
  const labels = new Map<string, { number: string | null; page: string | null; kind: RefKind | null }>();
  const cites = new Map<string, string>();
  const kinds = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^\\(newlabel|bibcite)\{/.exec(line);
    if (!m) continue;
    const name = group(line, m[0].length - 1);
    const value = name && group(line, name[1]);
    if (!name || !value) continue;
    if (m[1] === 'bibcite') {
      // natbib writes {number}{year}{authors}
      const first = value[0].startsWith('{') ? group(value[0], 0)?.[0] : value[0];
      const cite = first === undefined ? null : plain(first);
      if (cite) cites.set(name[0], cite);
    } else if (name[0].endsWith('@cref')) {
      const type = /^\{\[([a-zA-Z]+)\]/.exec(value[0])?.[1];
      if (type) kinds.set(name[0].slice(0, -5), type);
    } else {
      const parts: string[] = [];
      let at = 0;
      for (let part = group(value[0], at); part; part = group(value[0], at)) {
        parts.push(part[0]);
        at = part[1];
      }
      const anchor = /^([a-zA-Z]+)\./.exec(parts[3] ?? '')?.[1];
      labels.set(name[0], { number: plain(parts[0] ?? ''), page: plain(parts[1] ?? ''), kind: anchor ? kindOf(anchor) : null });
    }
  }
  for (const [name, type] of kinds) {
    const label = labels.get(name);
    const kind = kindOf(type);
    if (label && kind) label.kind = kind;
  }
  return { labels, cites };
}
