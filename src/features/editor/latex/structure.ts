/** Folding ranges and matching environments, computed from plain lines. Pure. */
export interface Fold { start: number; end: number }

const LEVEL: Record<string, number> = {
  part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5,
};
const strip = (line: string) => line.replace(/(^|[^\\])%.*$/, '$1');

export function foldingRanges(lines: string[]): Fold[] {
  const folds: Fold[] = [];
  const environments: { name: string; line: number }[] = [];
  const sections: { level: number; line: number }[] = [];
  let lastContent = 0;
  const closeSections = (level: number, end: number) => {
    while (sections.length && sections[sections.length - 1]!.level >= level) {
      const s = sections.pop()!;
      if (end > s.line) folds.push({ start: s.line, end });
    }
  };
  lines.forEach((raw, i) => {
    const line = strip(raw);
    const number = i + 1;
    const section = /\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*[[{]/.exec(line);
    if (section) closeSections(LEVEL[section[1]!]!, lastContent);
    if (line.includes('\\end{document}')) closeSections(0, lastContent);
    if (section) sections.push({ level: LEVEL[section[1]!]!, line: number });
    for (const m of line.matchAll(/\\(begin|end)\{([^}]*)\}/g)) {
      if (m[1] === 'begin') environments.push({ name: m[2]!, line: number });
      else {
        const at = environments.map((e) => e.name).lastIndexOf(m[2]!);
        if (at < 0) continue;
        const open = environments[at]!;
        environments.length = at;
        if (number - 1 > open.line) folds.push({ start: open.line, end: number - 1 });
      }
    }
    if (raw.trim()) lastContent = number;
  });
  closeSections(0, lastContent);
  return folds.sort((a, b) => a.start - b.start);
}

export interface NameSpan { from: number; to: number }

/**
 * Offsets of the environment name matching the one at `offset` (inside `\begin{..}` or
 * `\end{..}`), used to keep the pair in step while typing.
 */
export function matchingEnvironment(text: string, offset: number): { own: NameSpan; other: NameSpan } | null {
  const tokens = [...text.matchAll(/\\(begin|end)\{([^{}\n]*)\}/g)].map((m) => {
    const from = m.index + m[1]!.length + 2;
    return { begin: m[1] === 'begin', from, to: from + m[2]!.length };
  });
  const at = tokens.findIndex((t) => offset >= t.from && offset <= t.to);
  if (at < 0) return null;
  const own = tokens[at]!;
  const step = own.begin ? 1 : -1;
  let depth = 0;
  for (let i = at + step; i >= 0 && i < tokens.length; i += step) {
    const t = tokens[i]!;
    if (t.begin === own.begin) depth++;
    else if (depth === 0) return { own, other: t };
    else depth--;
  }
  return null;
}

/** The environment to close when Enter follows an unbalanced `\begin{name}`. */
export function unclosedBegin(linePrefix: string, rest: string): string | null {
  const m = /\\begin\{([^{}]+)\}(?:\{[^{}]*\}|\[[^\]]*\])*\s*$/.exec(linePrefix);
  if (!m) return null;
  const name = m[1]!;
  let depth = 1;
  const escaped = name.replace(/[*.+?^${}()|[\]\\]/g, '\\$&');
  for (const t of rest.matchAll(new RegExp(`\\\\(begin|end)\\{${escaped}\\}`, 'g'))) {
    depth += t[1] === 'begin' ? 1 : -1;
    if (depth === 0) return null;
  }
  return name;
}
