export interface SearchOptions { regex: boolean; caseSensitive: boolean; wholeWord: boolean }
export interface TextHit { line: number; column: number; length: number; preview: string; after: string }

export function buildPattern(query: string, o: SearchOptions): RegExp {
  let source = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (o.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  return new RegExp(source, `gmu${o.caseSensitive ? '' : 'i'}`);
}

/** Replaces every match; `$1` groups expand only for regular expression searches. */
export function replaceAll(text: string, pattern: RegExp, replacement: string, regex: boolean): string {
  return regex ? text.replace(pattern, replacement) : text.replace(pattern, () => replacement);
}

export function findInText(text: string, pattern: RegExp, replacement: string, regex: boolean, limit = 1000): TextHit[] {
  const hits: TextHit[] = [];
  let line = 1;
  let lineStart = 0;
  let scanned = 0;
  for (const match of text.matchAll(pattern)) {
    if (match[0] === '') continue;
    for (let i = text.indexOf('\n', scanned); i >= 0 && i < match.index; i = text.indexOf('\n', i + 1)) {
      line++;
      lineStart = i + 1;
    }
    scanned = match.index;
    let lineEnd = text.indexOf('\n', match.index);
    if (lineEnd < 0) lineEnd = text.length;
    const single = new RegExp(pattern.source, pattern.flags.replace('g', 'y'));
    single.lastIndex = match.index;
    const replaced = replaceAll(text, single, replacement, regex);
    hits.push({
      line,
      column: match.index - lineStart + 1,
      length: match[0].length,
      preview: text.slice(lineStart, lineEnd).replace(/\r$/, ''),
      after: replaced.slice(match.index, replaced.length - (text.length - match.index - match[0].length)),
    });
    if (hits.length >= limit) break;
  }
  return hits;
}
