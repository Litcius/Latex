import type { BibEntry, BibFile } from './types';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const IDENT = /[^\s{}(),="#%'@]+/y;

/** A tolerant BibTeX parser. Text outside entries is ignored, as BibTeX does. */
export function parseBib(source: string): BibFile {
  const out: BibFile = { entries: [], strings: {}, comments: [], errors: [], duplicateKeys: [] };
  const macros = new Map<string, string>(MONTHS.map((m) => [m.slice(0, 3), m[0]!.toUpperCase() + m.slice(1)]));
  const n = source.length;
  const keys = new Set<string>();
  let pos = 0;

  const space = () => {
    while (pos < n && /\s/.test(source[pos]!)) pos++;
  };
  const ident = (): string => {
    space();
    IDENT.lastIndex = pos;
    const m = IDENT.exec(source);
    if (!m) return '';
    pos += m[0].length;
    return m[0];
  };
  /** Reads {...} or "..." at pos; returns the inner text or null when unterminated. */
  const delimited = (): string | null => {
    const open = source[pos];
    let depth = 0;
    for (let i = pos + 1; i < n; i++) {
      const c = source[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') {
        if (open === '{' && depth === 0) { const s = source.slice(pos + 1, i); pos = i + 1; return s; }
        depth--;
      } else if (c === '"' && open === '"' && depth === 0) {
        const s = source.slice(pos + 1, i);
        pos = i + 1;
        return s;
      }
    }
    return null;
  };
  const value = (): { value: string; raw: string; from: number; to: number } | null => {
    space();
    const from = pos;
    let text = '';
    for (;;) {
      space();
      const c = source[pos];
      if (c === '{' || c === '"') {
        const s = delimited();
        if (s === null) return null;
        text += s;
      } else {
        const word = ident();
        if (!word) return null;
        text += /^\d+$/.test(word) ? word : macros.get(word.toLowerCase()) ?? word;
      }
      const to = pos;
      space();
      if (source[pos] !== '#') return { value: text, raw: source.slice(from, to), from, to };
      pos++;
    }
  };

  for (;;) {
    const at = source.indexOf('@', pos);
    if (at < 0) break;
    pos = at + 1;
    const type = ident().toLowerCase();
    space();
    const open = source[pos];
    if (!type) continue;
    if (type === 'comment') {
      if (open === '{') delimited();
      else {
        const end = source.indexOf('\n', pos);
        pos = end < 0 ? n : end;
      }
      out.comments.push({ from: at, to: pos });
      continue;
    }
    if (open !== '{' && open !== '(') continue;
    const close = open === '{' ? '}' : ')';
    const error = (message: string) => {
      out.errors.push({ from: at, to: pos, message });
      // resume at the next entry that starts a line
      const next = /\n[ \t]*@/g;
      next.lastIndex = at + 1;
      const m = next.exec(source);
      pos = m ? m.index : n;
    };
    pos++;
    if (type === 'preamble') {
      if (value() === null) error('malformed @preamble');
      else { space(); if (source[pos] === close) pos++; }
      continue;
    }
    if (type === 'string') {
      const name = ident().toLowerCase();
      space();
      if (!name || source[pos] !== '=') { error('malformed @string'); continue; }
      pos++;
      const v = value();
      if (!v) { error('malformed @string value'); continue; }
      macros.set(name, v.value);
      out.strings[name] = v.value;
      space();
      if (source[pos] === close) pos++;
      else error('unterminated @string');
      continue;
    }
    space();
    const keyStart = pos;
    while (pos < n && source[pos] !== ',' && source[pos] !== close && !/\s/.test(source[pos]!)) pos++;
    const key = source.slice(keyStart, pos);
    if (!key || key.includes('=')) { error('entry without a key'); continue; }
    const entry: BibEntry = { type, key, fields: {}, fieldList: [], from: at, to: pos };
    let problem: string | null = null;
    for (;;) {
      space();
      if (source[pos] === ',') { pos++; continue; }
      if (source[pos] === close) { pos++; break; }
      if (pos >= n) { problem = 'unterminated entry'; break; }
      const fieldStart = pos;
      const name = ident().toLowerCase();
      space();
      if (!name || source[pos] !== '=') { problem = `expected "name = value" in ${key}`; break; }
      pos++;
      const v = value();
      if (!v) { problem = `unterminated value of ${name} in ${key}`; break; }
      entry.fieldList.push({ name, value: v.value, raw: v.raw, from: fieldStart, to: v.to });
      entry.fields[name] = v.value;
      space();
      if (source[pos] !== ',' && source[pos] !== close) { problem = `missing comma in ${key}`; break; }
    }
    entry.to = pos;
    out.entries.push(entry);
    if (keys.has(key)) { if (!out.duplicateKeys.includes(key)) out.duplicateKeys.push(key); }
    else keys.add(key);
    if (problem) {
      error(problem);
      entry.to = Math.min(entry.to, pos);
    }
  }
  return out;
}
