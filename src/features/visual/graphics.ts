/**
 * Which blocks are pictures written in LaTeX, and what of them is set for their preview. Text that
 * is not certainly only a picture is left alone and stays source.
 */

const PICTURES = new Set(['tikzpicture', 'tikzcd', 'circuitikz', 'forest', 'pgfpicture']);
/** Environments around pictures; their captions and labels are not part of the picture. */
const WRAPPERS = new Set(['figure', 'figure*', 'scheme', 'scheme*', 'center']);
/** Commands with this many braced arguments before the one that holds the picture. */
const BOXES: Record<string, number> = { resizebox: 2, scalebox: 1, adjustbox: 1, chemname: 0 };
/** Layout commands and settings, with the number of braced arguments they take. */
const PLAIN: Record<string, number> = {
  quad: 0, qquad: 0, hfill: 0, hfil: 0, par: 0, smallskip: 0, medskip: 0, bigskip: 0, noindent: 0, newline: 0,
  centering: 0, hspace: 1, vspace: 1, setchemfig: 1, tikzset: 1, pgfplotsset: 1, definecolor: 3,
};

/** Comments blanked out, so that offsets stay the same. */
const masked = (text: string) => text.replace(/(\\[\s\S])|%[^\n]*/g, (m, escape: string | undefined) => escape ?? ' '.repeat(m.length));

const space = (s: string, at: number) => {
  while (at < s.length && /\s/.test(s[at]!)) at++;
  return at;
};

/** The position after the group that opens at `at`, or -1. */
function group(s: string, at: number, open = '{', close = '}'): number {
  if (s[at] !== open) return -1;
  let depth = 0;
  let braces = 0;
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (open !== '{' && c === '{') braces++;
    else if (open !== '{' && c === '}') braces--;
    else if (braces) continue;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return i + 1;
  }
  return -1;
}

/** Past `*` and `[..]` arguments. */
function options(s: string, at: number): number {
  if (s[at] === '*') at++;
  for (;;) {
    const next = space(s, at);
    const end = group(s, next, '[', ']');
    if (end < 0) return at;
    at = end;
  }
}

/** The position after `\end{name}` matching the `\begin{name}` that ends at `at`, or -1. */
function environmentEnd(s: string, at: number, name: string): number {
  const marks = new RegExp(`\\\\(begin|end)\\s*\\{${name.replace('*', '\\*')}\\}`, 'g');
  marks.lastIndex = at;
  let depth = 1;
  for (let m = marks.exec(s); m; m = marks.exec(s)) {
    depth += m[1] === 'begin' ? 1 : -1;
    if (!depth) return marks.lastIndex;
  }
  return -1;
}

interface Scan {
  /** a picture that TeX draws, not only an image file */
  drawn: boolean;
  /** where rows end: paragraph breaks and line breaks outside every picture */
  breaks: [number, number][];
}

/** Whether `s[from, to)` holds pictures and layout only. */
function scan(s: string, from: number, to: number, out: Scan): boolean {
  let at = from;
  while (at < to) {
    const blank = /^[ \t]*\r?\n(?:[ \t]*\r?\n)+/.exec(s.slice(at, to));
    if (blank) {
      out.breaks.push([at, at + blank[0].length]);
      at += blank[0].length;
      continue;
    }
    if (/[\s~]/.test(s[at]!)) { at++; continue; }
    if (s[at] !== '\\') return false;
    const symbol = s[at + 1] ?? '';
    if (symbol === '\\') {
      const end = options(s, at + 2);
      out.breaks.push([at, end]);
      at = end;
      continue;
    }
    if (',;:! '.includes(symbol)) { at += 2; continue; }
    const name = /^\\([a-zA-Z]+)/.exec(s.slice(at))?.[1];
    if (!name) return false;
    let next = at + name.length + 1;
    if (name === 'begin') {
      const open = /^\s*\{([a-zA-Z]+\*?)\}/.exec(s.slice(next));
      if (!open || !PICTURES.has(open[1]!)) return false;
      next = environmentEnd(s, next + open[0].length, open[1]!);
      out.drawn = true;
    } else if (name === 'schemestart') {
      const stop = s.indexOf('\\schemestop', next);
      next = stop < 0 ? -1 : stop + '\\schemestop'.length;
      out.drawn = true;
    } else if (name === 'chemfig') {
      next = group(s, space(s, options(s, next)));
      out.drawn = true;
    } else if (name === 'tikz') {
      next = space(s, options(s, next));
      if (s[next] === '{') next = group(s, next);
      else {
        const end = s.indexOf(';', next);
        next = end < 0 ? -1 : end + 1;
      }
      out.drawn = true;
    } else if (name === 'includegraphics') {
      next = group(s, space(s, options(s, next)));
    } else if (Object.hasOwn(BOXES, name)) {
      next = options(s, next);
      for (let i = 0; i < BOXES[name]! && next >= 0; i++) next = group(s, space(s, next));
      const open = next < 0 ? -1 : space(s, next);
      const end = open < 0 ? -1 : group(s, open);
      // the rows of a box are its own
      if (end < 0 || !scan(s, open + 1, end - 1, { drawn: false, breaks: [] })) return false;
      out.drawn ||= /\\(?:chemfig|tikz|schemestart|begin)/.test(s.slice(open, end));
      next = end;
      // \chemname takes the name after the structure
      if (name === 'chemname') next = group(s, space(s, next));
    } else if (Object.hasOwn(PLAIN, name)) {
      next = options(s, next);
      for (let i = 0; i < PLAIN[name]! && next >= 0; i++) next = group(s, space(s, next));
    } else return false;
    if (next < 0 || next > to) return false;
    at = next;
  }
  return true;
}

/** Removes every `\name*[..]{..}` of the names given, leaving comments and the rest as written. */
function without(text: string, names: RegExp): string {
  for (;;) {
    const s = masked(text);
    const m = names.exec(s);
    if (!m) return text;
    const open = space(s, options(s, m.index + m[0].length));
    const end = group(s, open);
    if (end < 0) return text;
    text = text.slice(0, m.index) + text.slice(end);
  }
}

/** The snippet to set for the picture that `text`, one block, is made of; else null. */
export function pictureSnippet(text: string): string | null {
  let body = text.trim();
  const outer = /^\\begin\s*\{([a-zA-Z]+\*?)\}/.exec(body);
  if (outer && WRAPPERS.has(outer[1]!)) {
    const s = masked(body);
    const end = environmentEnd(s, outer[0].length, outer[1]!);
    if (end !== s.trimEnd().length) return null;
    const close = s.lastIndexOf('\\end', end);
    body = body.slice(options(s, outer[0].length), close);
    body = without(body, /\\(?:caption|captionsetup|label)(?![a-zA-Z])/);
    body = body.replace(/\\centering(?![a-zA-Z])/g, '');
  }
  body = body.trim();
  const s = masked(body);
  const found: Scan = { drawn: false, breaks: [] };
  if (!scan(s, 0, s.length, found) || !found.drawn) return null;
  if (!found.breaks.length) return body;
  // one box has no lines: several rows are set as a one-column table
  const rows: string[] = [];
  let at = 0;
  for (const [from, to] of [...found.breaks, [s.length, s.length] as const]) {
    if (s.slice(at, from).trim()) rows.push(body.slice(at, from).trim());
    at = to;
  }
  return rows.length > 1 ? `\\begin{tabular}{@{}c@{}}\n${rows.join('\n\\\\[1ex]\n')}\n\\end{tabular}` : rows[0]!;
}

/** A commutative diagram written as display math or in an equation. */
export function diagramSnippet(text: string): string | null {
  if (!/\\begin\s*\{tikzcd\}/.test(masked(text))) return null;
  const body = without(text.trim(), /\\label(?![a-zA-Z])/)
    .replace(/^(?:\$\$|\\\[|\\begin\s*\{(?:equation\*?|displaymath)\})/, '')
    .replace(/(?:\$\$|\\\]|\\end\s*\{(?:equation\*?|displaymath)\})$/, '')
    .trim();
  return /\\(?:begin\s*\{(?:equation|align|gather|multline)|\\)/.test(body.replace(/\\begin\s*\{tikzcd\}[\s\S]*?\\end\s*\{tikzcd\}/g, ''))
    ? null : `$\\displaystyle ${body}$`;
}

/** Whether the plot or diagram builder can read the drawing in `text`, so that opening it is of use. */
export async function builderReads(text: string): Promise<boolean> {
  const [{ locateDrawing }, { recognize }, { fromTikz }] = await Promise.all([
    import('../../lib/drawn'), import('../plot/pgf'), import('../diagram/tikz'),
  ]);
  const at = locateDrawing(text);
  if ('reason' in at) return false;
  return !('reason' in (at.code.includes('% litcius-plot') ? recognize(at.code) : fromTikz(at.code)));
}
