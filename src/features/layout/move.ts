/**
 * Moving a figure's source block to another place between the blocks of its file. The text is a
 * list of blocks and the white space between them; a move only takes the figure and its two gaps
 * to another gap, so nothing else changes and moving back gives the same file. What could change
 * the meaning is refused. A move to another file is not offered.
 */
import { type Block, blocks, parse, type SyntaxNode, type TextEdit, walk } from '@litcius/latex-model';
import { msg } from '../../i18n';

export const MOVE_REFUSALS = {
  nested: msg('It is inside another environment or group, or shares its lines with other text.'),
  scope: msg('A group or conditional is open there.'),
  claim: msg('A linked claim spans this place.'),
  setting: msg('It would pass a setting, definition or included file that could change the figure.'),
  paragraph: msg('It would split or join a paragraph.'),
} as const;
export type MoveRefusal = typeof MOVE_REFUSALS[keyof typeof MOVE_REFUSALS];

/** A block and the claim markers that belong to it. */
export interface Item { from: number; to: number; block: Block }

const COMMENT_ABOVE = /\n[ \t]*(%(?!litcius:end:)[^\r\n]*\r?\n[ \t]*)$/;
const CLAIM_END = /^[ \t]*\r?\n[ \t]*(%litcius:end:[^\r\n]*)/;

export function bodyItems(text: string): { items: Item[]; start: number; end: number } {
  const all = blocks(text);
  const doc = all.find((b) => b.id === 'preamble');
  const tail = all.find((b) => b.id === 'end');
  const start = doc ? doc.contentTo : 0;
  const end = tail ? tail.from : text.length;
  const items: Item[] = [];
  for (const block of all) {
    if (block === doc || block === tail || block.id === 'blank') continue;
    const previous = items.at(-1);
    let from = Math.max(block.from, previous?.to ?? start);
    from += /^\s*/.exec(text.slice(from, block.contentTo))![0].length;
    if (from >= block.contentTo) continue;
    let to = block.contentTo;
    // a claim's closing marker on the next line stays with what it closes
    for (let m; (m = CLAIM_END.exec(text.slice(to, end)));) to += m[0].length;
    // comment lines right above a figure are its own, also inside a paragraph
    if (block.kind === 'figure' && previous) {
      for (let m; (m = COMMENT_ABOVE.exec(text.slice(previous.from, from)));) {
        from -= m[1]!.length;
        previous.to = previous.from + text.slice(previous.from, from).trimEnd().length;
      }
      if (previous.to <= previous.from) items.pop();
    }
    items.push({ from, to, block });
  }
  return { items, start, end };
}

const gapText = (text: string, body: ReturnType<typeof bodyItems>, gap: number) =>
  text.slice(body.items[gap - 1]?.to ?? body.start, body.items[gap]?.from ?? body.end);

const blank = (gap: string) => /\n[ \t\r]*\n/.test(gap);

/* ---------- what lies between ---------- */

/** Commands and comments that act on the text after them: not inside an environment, group or formula. */
function exposed(text: string): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  walk(parse(text).root, (n, ancestors) => {
    if (ancestors.some((a) => a.type === 'group' || a.type === 'math' || (a.type === 'environment' && a.name !== 'document'))) return false;
    if (n.type === 'command' || n.type === 'comment') out.push(n);
    return true;
  });
  return out;
}

/** Whether a group, conditional or claim is open at `at`. */
function open(text: string, nodes: SyntaxNode[], at: number): MoveRefusal | null {
  let groups = 0;
  let conditions = 0;
  let claims = 0;
  let defining = false;
  for (const n of nodes) {
    if (n.from >= at) break;
    if (n.type === 'comment') {
      const marker = /^%litcius:(begin|end):/.exec(text.slice(n.from, n.to));
      if (marker) claims += marker[1] === 'begin' ? 1 : -1;
      continue;
    }
    const name = n.name!;
    if (name === 'begingroup' || name === 'bgroup') groups++;
    else if (name === 'endgroup' || name === 'egroup') groups--;
    else if (name === 'fi') conditions--;
    else if (/^if(?!f$|thenelse$)/.test(name) && !defining) conditions++;
    defining = name === 'newif' || name === 'let';
  }
  return groups || conditions ? MOVE_REFUSALS.scope : claims ? MOVE_REFUSALS.claim : null;
}

const SETTINGS = new Set(['setlength', 'addtolength', 'setcounter', 'addtocounter', 'stepcounter', 'numberwithin', 'counterwithin',
  'counterwithout', 'graphicspath', 'DeclareGraphicsExtensions', 'DeclareGraphicsRule', 'captionsetup', 'floatsetup', 'setkeys',
  'appendix', 'onecolumn', 'twocolumn', 'selectlanguage', 'color', 'makeatletter', 'makeatother', 'input', 'include', 'subfile',
  'import', 'subimport', 'usepackage', 'centering', 'raggedright', 'raggedleft', 'tiny', 'scriptsize', 'footnotesize', 'small',
  'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'bfseries', 'itshape', 'sffamily', 'ttfamily', 'rmfamily',
  'normalfont', 'linespread', 'baselinestretch', 'renewenvironment', 'catcode']);
const DEFINING = /^(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|newenvironment|def|edef|gdef|xdef|let|newsavebox|sbox|savebox|newlength)$/;

/** Whether passing `from..to` could change what the figure means. */
function passes(text: string, nodes: SyntaxNode[], from: number, to: number, figure: string): boolean {
  const used = new Set([...figure.matchAll(/\\([A-Za-z@]+)/g)].map((m) => m[1]!).concat('thefigure', 'figurename'));
  for (const m of figure.matchAll(/\\begin\{([^}]*)\}/g)) used.add(m[1]!);
  return nodes.some((n) => {
    if (n.type !== 'command' || n.from < from || n.from >= to) return false;
    if (SETTINGS.has(n.name!)) return true;
    if (!DEFINING.test(n.name!)) return false;
    const defined = /^\\[A-Za-z]+\*?\s*\{?\s*\\?([A-Za-z@]+)/.exec(text.slice(n.from, n.from + 200))?.[1];
    return !defined || used.has(defined);
  });
}

/* ---------- moving ---------- */

/** The item that is the figure written at `from`, standing on lines of its own. */
function figureItem(text: string, items: Item[], from: number): number {
  return items.findIndex((item) => item.block.kind === 'figure' && item.block.contentFrom === from && item.block.editable
    && /(?:^|\n)[ \t]*$/.test(text.slice(0, item.from)) && /^[ \t]*(?:\r?\n|$)/.test(text.slice(item.to)));
}

interface Plan { edits: TextEdit[]; figureFrom: number }

/**
 * Moves the figure starting at `from` into gap `gap` (before item `gap`). The result also says
 * where its environment starts afterwards.
 */
export function move(text: string, from: number, gap: number): Plan | MoveRefusal {
  const body = bodyItems(text);
  const i = figureItem(text, body.items, from);
  if (i < 0) return MOVE_REFUSALS.nested;
  const last = body.items.length;
  if (gap === i || gap === i + 1 || gap < 0 || gap > last) return { edits: [], figureFrom: from };
  const item = body.items[i]!;
  const nodes = exposed(text);
  const to = body.items[gap - 1]?.to ?? body.start;
  // the figure's own claim markers may surround it; nothing else may be open
  const problem = open(text, nodes, item.from) ?? open(text, nodes, to);
  if (problem) return problem;
  const chunk = text.slice(item.from, item.to);
  if (passes(text, nodes, Math.min(to, item.to), Math.max(to, item.from), chunk)) return MOVE_REFUSALS.setting;

  // the figure's gaps `l` and `r`, and the gap `g` it goes into
  const l = gapText(text, body, i);
  const r = gapText(text, body, i + 1);
  const g = gapText(text, body, gap);
  const [L, R, G] = [blank(l), blank(r), blank(g)];
  const top = i === 0;
  const bottom = i === last - 1;
  let before: string;
  let after: string;
  let left: string;
  // the gaps at the two ends of the body stay where they are
  if (gap === 0) [before, after, left] = bottom ? [g, l, r] : [g, r, l];
  else if (gap === last) [before, after, left] = top ? [r, g, l] : [l, g, r];
  else if (top) [before, after, left] = [g, r, l];
  else if (bottom) [before, after, left] = [l, g, r];
  else if ((L || R) === G) [before, after, left] = [l, r, g];
  else if (!L && !R) [before, after, left] = [g, l, r];
  else if (L && !R) [before, after, left] = [r, g, l];
  else return MOVE_REFUSALS.paragraph;
  // nothing may be split or joined: around the old place and around the new one
  const inner = i > 0 && i < last - 1;
  if (inner && blank(left) !== (L || R)) return MOVE_REFUSALS.paragraph;
  if (gap > 0 && gap < last && (blank(before) || blank(after)) !== G) return MOVE_REFUSALS.paragraph;

  const gapFrom = (n: number) => body.items[n - 1]?.to ?? body.start;
  const gapTo = (n: number) => body.items[n]?.from ?? body.end;
  const removal: TextEdit = { from: gapFrom(i), to: gapTo(i + 1), insert: left };
  const insertion: TextEdit = { from: gapFrom(gap), to: gapTo(gap), insert: before + chunk + after };
  const edits = [removal, insertion].sort((a, b) => a.from - b.from);
  const shift = gap < i ? 0 : removal.insert.length - (removal.to - removal.from);
  return { edits, figureFrom: insertion.from + shift + before.length + (from - item.from) };
}
