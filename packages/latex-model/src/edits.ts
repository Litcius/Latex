import type { TextEdit } from './types';

/** Applies non-overlapping edits expressed against `source`. Throws on invalid input. */
export function applyEdits(source: string, edits: readonly TextEdit[]): string {
  const sorted = edits.map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.from - b.e.from || a.e.to - b.e.to || a.i - b.i);
  let out = '';
  let pos = 0;
  for (const { e } of sorted) {
    if (!Number.isInteger(e.from) || !Number.isInteger(e.to) || e.from < 0 || e.to < e.from || e.to > source.length) {
      throw new RangeError(`edit out of bounds: ${e.from}..${e.to} (length ${source.length})`);
    }
    if (e.from < pos) throw new RangeError(`overlapping edits at ${e.from}`);
    out += source.slice(pos, e.from) + e.insert;
    pos = e.to;
  }
  return out + source.slice(pos);
}

export function detectEol(source: string): string {
  const i = source.indexOf('\n');
  return i > 0 && source[i - 1] === '\r' ? '\r\n' : '\n';
}
