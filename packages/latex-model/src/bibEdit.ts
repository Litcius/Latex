/**
 * Lossless changes to .bib sources: every function returns edits that touch only the bytes of what
 * changes, so comments, @string definitions, unknown fields and formatting survive.
 */
import type { BibEntry, BibFile, TextEdit } from './types';
import { parseBib } from './bib';
import { BIB_TYPES } from './bibTypes';
import { index } from './outline';

export class BibError extends Error {}

/** Braces must pair up, or the value would swallow the rest of the file. */
export function balancedBraces(value: string): boolean {
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') i++;
    else if (value[i] === '{') depth++;
    else if (value[i] === '}' && --depth < 0) return false;
  }
  return depth === 0 && !/(^|[^\\])(\\\\)*\\$/.test(value);
}

export const validKey = (key: string): boolean => /^[^\s{}(),="#%'\\~]+$/.test(key);

function checkValue(name: string, value: string): void {
  if (!balancedBraces(value)) throw new BibError(`The braces in “${name}” do not match.`);
}

const eolOf = (source: string): string => (source.includes('\r\n') ? '\r\n' : '\n');

function keyRange(source: string, entry: BibEntry): { from: number; to: number } {
  const open = source.slice(entry.from).search(/[{(]/);
  let from = entry.from + open + 1;
  while (/\s/.test(source[from]!)) from++;
  return { from, to: from + entry.key.length };
}

export function setKey(source: string, entry: BibEntry, key: string): TextEdit[] {
  if (!validKey(key)) throw new BibError(`“${key}” is not a usable citation key.`);
  return key === entry.key ? [] : [{ ...keyRange(source, entry), insert: key }];
}

export function setType(source: string, entry: BibEntry, type: string): TextEdit[] {
  if (!/^[A-Za-z]+$/.test(type)) throw new BibError(`“${type}” is not an entry type.`);
  if (type.toLowerCase() === entry.type) return [];
  const from = entry.from + /^@\s*/.exec(source.slice(entry.from))![0].length;
  return [{ from, to: from + entry.type.length, insert: type.toLowerCase() }];
}

/** Sets, adds or (with an empty value) removes one field. */
export function setField(source: string, entry: BibEntry, name: string, value: string): TextEdit[] {
  const lower = name.toLowerCase();
  if (!/^[^\s{}(),="#%'@\\]+$/.test(lower)) throw new BibError(`“${name}” is not a field name.`);
  const field = [...entry.fieldList].reverse().find((f) => f.name === lower);
  if ((field?.value ?? '') === value) return [];
  checkValue(name, value);
  if (field && value !== '') {
    const from = field.to - field.raw.length;
    const quoted = field.raw.startsWith('"') && field.raw.endsWith('"') && !value.includes('"');
    const bare = /^\d+$/.test(field.raw) && /^\d+$/.test(value);
    return [{ from, to: field.to, insert: bare ? value : quoted ? `"${value}"` : `{${value}}` }];
  }
  if (field) {
    let from = field.from;
    while (source[from - 1] === ' ' || source[from - 1] === '\t') from--;
    if (source[from - 1] === '\n') from -= source[from - 2] === '\r' ? 2 : 1;
    const comma = /^[ \t]*,/.exec(source.slice(field.to));
    return [{ from, to: field.to + (comma?.[0].length ?? 0), insert: '' }];
  }
  const last = entry.fieldList[entry.fieldList.length - 1];
  const after = last ? last.to : keyRange(source, entry).to;
  const oneLine = !source.slice(entry.from, entry.to).includes('\n');
  const indent = last && !oneLine ? /[ \t]*$/.exec(source.slice(0, last.from))![0] || '  ' : '  ';
  const text = `${oneLine ? ' ' : eolOf(source) + indent}${lower} = {${value}}`;
  const comma = /^\s*,/.exec(source.slice(after));
  return comma
    ? [{ from: after + comma[0].length, to: after + comma[0].length, insert: `${text},` }]
    : [{ from: after, to: after, insert: `,${text}` }];
}

export function deleteEntry(source: string, entry: BibEntry): TextEdit[] {
  const trailing = /^[ \t]*(\r?\n)?([ \t]*\r?\n)?/.exec(source.slice(entry.to))![0];
  return [{ from: entry.from, to: entry.to + trailing.length, insert: '' }];
}

export function formatEntry(type: string, key: string, fields: readonly (readonly [string, string])[], eol = '\n'): string {
  if (!/^[A-Za-z]+$/.test(type)) throw new BibError(`“${type}” is not an entry type.`);
  if (!validKey(key)) throw new BibError(`“${key}” is not a usable citation key.`);
  const lines = fields.filter(([, v]) => v !== '').map(([name, value]) => {
    checkValue(name, value);
    return `  ${name.toLowerCase()} = {${value}},`;
  });
  return [`@${type.toLowerCase()}{${key},`, ...lines, '}'].join(eol);
}

/** Appends entry text at the end of a file, separated by one blank line. */
export function appendEntry(source: string, text: string): TextEdit[] {
  const eol = eolOf(source);
  const gap = source === '' || /\n[ \t]*\r?\n$/.test(source) ? '' : source.endsWith('\n') ? eol : eol + eol;
  return [{ from: source.length, to: source.length, insert: `${gap}${text.split(/\r?\n/).join(eol)}${eol}` }];
}

export function duplicateEntry(source: string, entry: BibEntry, key: string): TextEdit[] {
  const range = keyRange(source, entry);
  const copy = source.slice(entry.from, range.from) + key + source.slice(range.to, entry.to);
  if (!validKey(key)) throw new BibError(`“${key}” is not a usable citation key.`);
  return [{ from: entry.to, to: entry.to, insert: eolOf(source) + eolOf(source) + copy }];
}

const plain = (value: string): string => value
  .normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/\\(ss|ae|oe|aa|o|l)(?![a-zA-Z])/g, '$1')
  .replace(/\\[a-zA-Z]+|\\./g, '').replace(/[{}$]/g, '');

const year = (fields: Readonly<Record<string, string>>): string =>
  /\d{4}/.exec(fields.year ?? fields.date ?? '')?.[0] ?? '';

function familyName(names: string): string {
  const first = names.split(/\s+and\s+/)[0]!.trim();
  // A fully braced name is an organisation: take its first word.
  if (first.startsWith('{') && first.endsWith('}')) return plain(first).split(/\s+/)[0] ?? '';
  const flat = plain(first);
  if (flat.includes(',')) return flat.split(',')[0]!.replace(/\s+/g, '');
  const words = flat.split(/\s+/);
  return words[words.length - 1] ?? '';
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'on', 'of', 'in', 'for', 'and', 'to', 'towards', 'toward', 'with']);
export const DEFAULT_KEY_PATTERN = '{author}{year}{title}';

/** Fills `{author}`, `{year}`, `{title}` and `{journal}`; adds a, b, c… until the key is free. */
export function generateKey(pattern: string, fields: Readonly<Record<string, string>>, taken: Iterable<string>): string {
  const word = (text: string) => plain(text).split(/[^\p{L}\p{N}]+/u).find((w) => w && !STOP_WORDS.has(w.toLowerCase())) ?? '';
  const parts: Record<string, string> = {
    author: familyName(fields.author ?? fields.editor ?? ''),
    year: year(fields),
    title: word(fields.title ?? ''),
    journal: word(fields.journal ?? fields.journaltitle ?? ''),
  };
  const base = pattern.replace(/\{(author|year|title|journal)\}/g, (_, name: string) => parts[name]!.toLowerCase())
    .replace(/[^A-Za-z0-9_:.+/-]/g, '') || 'entry';
  const used = new Set([...taken].map((k) => k.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 1; ; n++) {
    const suffix = n <= 26 ? String.fromCharCode(96 + n) : String(n);
    if (!used.has((base + suffix).toLowerCase())) return base + suffix;
  }
}

export const normalizeDoi = (doi: string): string =>
  doi.trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();

/** Groups of entry positions that look like the same work: equal DOI, or equal title and year. */
export function findDuplicates(entries: readonly BibEntry[]): { reason: 'doi' | 'title'; items: number[] }[] {
  const groups = new Map<string, number[]>();
  entries.forEach((e, i) => {
    const doi = e.fields.doi && normalizeDoi(e.fields.doi);
    const title = plain(e.fields.title ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    for (const id of [doi && `doi\0${doi}`, title && `title\0${title}\0${year(e.fields)}`]) {
      if (id) groups.set(id, [...(groups.get(id) ?? []), i]);
    }
  });
  const seen = new Set<string>();
  return [...groups].flatMap(([id, items]) => {
    if (items.length < 2 || seen.has(items.join())) return [];
    seen.add(items.join());
    return [{ reason: id.startsWith('doi') ? 'doi' as const : 'title' as const, items }];
  });
}

export function validateEntry(entry: BibEntry): string[] {
  const problems: string[] = [];
  // A crossref inherits fields from another entry.
  if (!entry.fields.crossref && !entry.fields.xdata) {
    for (const need of BIB_TYPES[entry.type]?.required ?? []) {
      if (!need.split('|').some((name) => entry.fields[name]?.trim())) problems.push(`Missing ${need.replaceAll('|', ' or ')}`);
    }
  }
  if (entry.fields.doi && !/^10\.\d{4,9}\/\S+$/.test(normalizeDoi(entry.fields.doi))) problems.push('The DOI does not look valid');
  if (entry.fields.year && !/\d{4}|in press|forthcoming/i.test(entry.fields.year)) problems.push('The year has no four digits');
  if (!validKey(entry.key)) problems.push('The citation key has characters LaTeX cannot use');
  return problems;
}

/** Commands that act rather than typeset; suspicious in text that came from elsewhere. */
const ACTIVE = /\\(input|include|write|immediate|openin|openout|read|csname|def|edef|gdef|xdef|let|catcode|usepackage|newcommand|renewcommand|loop|special|directlua|pdffiledump|verbatiminput)(?![a-zA-Z])|\^\^/;

export interface ImportedEntry { type: string; key: string; fields: [string, string][]; warnings: string[] }

/**
 * Reads untrusted BibTeX. Only entries and their fields are taken over: @preamble, @string
 * definitions and loose text are dropped.
 */
export function importEntries(text: string): { entries: ImportedEntry[]; errors: string[] } {
  const bib: BibFile = parseBib(text);
  const errors = bib.errors.map((e) => e.message);
  const entries: ImportedEntry[] = [];
  const broken = new Set(bib.errors.map((e) => e.from));
  for (const e of bib.entries) {
    // A truncated record is worse than none.
    if (broken.has(e.from)) continue;
    const fields = Object.entries(e.fields);
    if (!/^[a-z]+$/.test(e.type) || fields.some(([, v]) => !balancedBraces(v))) {
      errors.push(`Entry ${e.key} is malformed and was left out.`);
      continue;
    }
    entries.push({
      type: e.type, key: e.key, fields,
      warnings: fields.filter(([, v]) => ACTIVE.test(v)).map(([n]) => `The field “${n}” contains LaTeX commands that can do more than print text.`),
    });
  }
  return { entries, errors };
}

/** `\cite` variant the project already uses, else the one its bibliography package expects. */
export function citationCommand(sources: readonly string[]): string {
  const counts = new Map<string, number>();
  let packages = '';
  for (const source of sources) {
    const ix = index(source, '');
    for (const c of ix.citations) if (!/^no|^full/i.test(c.command)) counts.set(c.command, (counts.get(c.command) ?? 0) + 1);
    packages += ix.packages.map((p) => `,${p.name}`).join('');
  }
  const common = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (common) return common;
  return /,biblatex\b/.test(packages) ? 'autocite' : /,natbib\b/.test(packages) ? 'citep' : 'cite';
}

/** Adds the keys to the citation around `offset`, or inserts a new one there. */
export function citeAt(source: string, offset: number, key: string | readonly string[], command: string): TextEdit[] {
  const wanted = [...new Set(typeof key === 'string' ? [key] : key)];
  if (!wanted.length) return [];
  const pattern = /\\[a-zA-Z]*[cC]ite[a-zA-Z]*\*?(?:\[[^\]\n]*\])*\{([^{}]*)\}/g;
  for (const m of source.matchAll(pattern)) {
    const open = m.index + m[0].length - m[1]!.length - 1;
    if (offset > m.index && offset <= open + m[1]!.length) {
      const keys = m[1]!.split(',').map((k) => k.trim());
      const added = wanted.filter((k) => !keys.includes(k)).join(',');
      if (!added) return [];
      const at = open + m[1]!.trimEnd().length;
      return [{ from: at, to: at, insert: keys.some(Boolean) ? `,${added}` : added }];
    }
  }
  return [{ from: offset, to: offset, insert: `\\${command}{${wanted.join(',')}}` }];
}

/** Edits per file that rename a citation key in entries, cross references and citations. */
export function renameKey(files: ReadonlyMap<string, string>, from: string, to: string): Map<string, TextEdit[]> {
  if (!validKey(to)) throw new BibError(`“${to}” is not a usable citation key.`);
  const out = new Map<string, TextEdit[]>();
  for (const [path, text] of files) {
    let edits: TextEdit[] = [];
    if (/\.bib$/i.test(path)) {
      const bib = parseBib(text);
      if (bib.entries.some((e) => e.key === to)) throw new BibError(`The key “${to}” is already used in ${path}.`);
      edits = bib.entries.flatMap((e) => [
        ...(e.key === from ? setKey(text, e, to) : []),
        ...['crossref', 'xdata', 'related', 'ids', 'entryset'].flatMap((name) => {
          const list = e.fields[name]?.split(',').map((k) => k.trim());
          return list?.includes(from) ? setField(text, e, name, list.map((k) => (k === from ? to : k)).join(',')) : [];
        }),
      ]);
    } else if (/\.(tex|ltx|sty|cls|tikz)$/i.test(path)) {
      edits = index(text, path).citations.filter((c) => c.key === from).map((c) => ({ from: c.from, to: c.to, insert: to }));
    }
    if (edits.length) out.set(path, edits.sort((a, b) => a.from - b.from));
  }
  return out;
}
