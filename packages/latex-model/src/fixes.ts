import type { Issue, TextEdit } from './types';
import { parseBib } from './bib';
import { generateKey, setKey } from './bibEdit';
import { index } from './outline';

export interface QuickFix { title: string; path: string; edits: TextEdit[] }

/** True when one insertion, deletion, substitution or a change of case turns `a` into `b`. */
function close(a: string, b: string): boolean {
  if (a.toLowerCase() === b.toLowerCase()) return true;
  if (a.length < 3 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  const rest = (s: string, skip: number) => s.slice(start + skip);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1);
}

/**
 * A change that cannot alter the meaning of anything that already works: correcting a reference
 * that resolves to nothing, or renaming the second definition of a repeated name.
 */
export function quickFix(issue: Issue, files: ReadonlyMap<string, string>): QuickFix | null {
  const text = files.get(issue.path);
  if (text === undefined) return null;
  const { path, from, to } = issue;
  const sources = [...files].filter(([p]) => /\.(tex|ltx)$/i.test(p)).map(([p, t]) => index(t, p));
  const bibs = [...files].filter(([p]) => /\.bib$/i.test(p)).flatMap(([, t]) => parseBib(t).entries);

  if (issue.code === 'undefined-ref' || issue.code === 'missing-citation') {
    const wrong = text.slice(from, to);
    const known = issue.code === 'undefined-ref'
      ? sources.flatMap((s) => s.labels.map((l) => l.name))
      : bibs.map((e) => e.key);
    const matches = [...new Set(known)].filter((k) => close(wrong, k));
    return matches.length === 1 ? { title: `Change to “${matches[0]}”`, path, edits: [{ from, to, insert: matches[0]! }] } : null;
  }
  if (issue.code === 'duplicate-label') {
    const label = text.slice(from, to);
    const m = /^\\label\s*\{([^{}]*)\}$/.exec(label);
    if (!m) return null;
    const taken = new Set(sources.flatMap((s) => s.labels.map((l) => l.name)));
    let n = 2;
    while (taken.has(`${m[1]}-${n}`)) n++;
    const at = from + label.indexOf('{') + 1;
    return { title: `Rename this label to “${m[1]}-${n}”`, path, edits: [{ from: at, to: at + m[1]!.length, insert: `${m[1]}-${n}` }] };
  }
  if (issue.code === 'duplicate-bib-key') {
    const entry = parseBib(text).entries.find((e) => e.from === from);
    if (!entry) return null;
    const key = generateKey(entry.key.replace(/[{}]/g, ''), {}, bibs.map((e) => e.key));
    return { title: `Rename this entry to “${key}”`, path, edits: setKey(text, entry, key) };
  }
  return null;
}
