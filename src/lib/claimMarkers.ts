/** The `%litcius:` comment pairs of a LaTeX text (docs/architecture/impact.md, Anchors). */

export interface ClaimRange {
  claimId: string;
  /** offsets of the linked text, between the two markers */
  from: number;
  to: number;
}

const MARKER = /%litcius:(begin|end):([A-Za-z0-9._-]+)[ \t]*(?:\r?\n)?/g;

/** Only complete pairs; anything else is the backend's to report and the user's to recover. */
export function claimRanges(text: string): ClaimRange[] {
  const open = new Map<string, number>();
  const out: ClaimRange[] = [];
  for (const m of text.matchAll(MARKER)) {
    if (text[m.index - 1] === '\\') continue;
    const [all, kind, claimId] = m;
    if (kind === 'begin') open.set(claimId!, m.index + all.length);
    else {
      const from = open.get(claimId!);
      if (from === undefined) continue;
      open.delete(claimId!);
      out.push({ claimId: claimId!, from, to: from + text.slice(from, m.index).trimEnd().length });
    }
  }
  return out;
}

export const isMarkerOnly = (text: string): boolean =>
  text.trim() !== '' && text.split('\n').every((line) => /^\s*(%litcius:(begin|end):\S+)?\s*$/.test(line));

/**
 * What would be linked for a selection: it is widened to white space, so that the markers change
 * nothing; without a selection it is the paragraph around the cursor. Null when there is no text.
 */
export function claimSelection(text: string, from: number, to: number): { from: number; to: number } | null {
  let a = Math.max(0, Math.min(from, to, text.length));
  let b = Math.min(text.length, Math.max(from, to));
  if (a === b) {
    const lines = text.split('\n');
    // comment lines, the markers among them, are not part of a paragraph's text
    const separates = (line: string) => /^\s*(%|$)|\\(begin|end)\{document\}/.test(line);
    let row = text.slice(0, a).split('\n').length - 1;
    if (separates(lines[row]!)) return null;
    let last = row;
    while (row > 0 && !separates(lines[row - 1]!)) row--;
    while (last + 1 < lines.length && !separates(lines[last + 1]!)) last++;
    const offset = (n: number) => lines.slice(0, n).reduce((sum, line) => sum + line.length + 1, 0);
    a = offset(row);
    b = offset(last) + lines[last]!.length;
    const trailing = /[ \t]%litcius:end:\S+[ \t\r]*$/.exec(text.slice(a, b));
    if (trailing) b = a + trailing.index;
  } else {
    while (a > 0 && !/\s/.test(text[a - 1]!) && !/\s/.test(text[a]!)) a--;
    while (b < text.length && !/\s/.test(text[b]!) && !/\s/.test(text[b - 1]!)) b++;
  }
  while (a < b && /\s/.test(text[a]!)) a++;
  while (b > a && /\s/.test(text[b - 1]!)) b--;
  return a < b ? { from: a, to: b } : null;
}

/** Where `quote`, whose white space was normalized, stands in `text`, searching from a line. */
export function findQuote(text: string, quote: string, line: number): { from: number; to: number } | null {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g');
  const start = text.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  pattern.lastIndex = start;
  const found = pattern.exec(text);
  return found ? { from: found.index, to: found.index + found[0].length } : null;
}
