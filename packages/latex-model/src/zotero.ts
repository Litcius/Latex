/**
 * Entries from Zotero in .bib files (docs/architecture/zotero.md). What Zotero answers is untrusted:
 * each entry is parsed and written again from its fields. These functions change nothing themselves;
 * they plan what the caller writes.
 */
import type { BibEntry } from './types';
import { parseBib } from './bib';
import { appendEntry, balancedBraces, formatEntry, validKey } from './bibEdit';

export interface ZoteroSource {
  library: string;
  itemKey: string;
  format: 'bibtex' | 'biblatex';
  citationKey: string | null;
  bibtex: string;
}
export interface ZoteroAddPlan {
  /** what to cite, in the order of the items; refused items have none */
  keys: string[];
  /** to append to the target file; empty if every item is already there */
  append: string;
  added: string[];
  reused: string[];
  warnings: string[];
  refused: { itemKey: string; reason: string }[];
}
export interface ZoteroLink { path: string; key: string; library: string; itemKey: string; format: 'bibtex' | 'biblatex' }
export interface ZoteroChange extends ZoteroLink {
  status: 'current' | 'updated' | 'conflict' | 'missing';
  before: string;
  after: string;
  from: number;
  to: number;
}

const LINK = 'litcius-zotero';
const LINK_VALUE = /^(user|group:\d{1,12})\/([A-Za-z0-9]{1,16})\/(bibtex|biblatex)\/([0-9a-f]{16})$/;
/** Fields that name files of this computer or are Litcius's own. */
const DROPPED = new Set(['file', 'local-url', 'localurl', LINK]);
const LOCAL = /file:\/\/|^\s*(\/(home|Users)\/|[A-Za-z]:\\)/;
/** Commands that have no business in a bibliography: the entry is refused. */
const UNSAFE = /\\(input|include|write|openin|openout|read|readline|def|edef|gdef|xdef|let|futurelet|catcode|csname|usepackage|RequirePackage|documentclass|immediate|special|directlua|luaexec|latelua|scantokens|newcommand|renewcommand|providecommand|newenvironment|makeatletter|ShellEscape|verbatiminput|lstinputlisting|InputIfFileExists|loop|expandafter|begin|end)(?![A-Za-z])/;
/** Commands usual in titles and names; others are kept and reported. */
const USUAL = new Set(('textit textbf textsc textrm textsf texttt textsuperscript textsubscript textup emph mathrm mathit mathbf mathcal mathsf text ensuremath url href ' +
  'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega ' +
  'times pm cdot sim approx leq geq infty partial nabla sqrt frac degree textdegree circ prime LaTeX TeX ' +
  'ss ae AE oe OE o O aa AA l L i j c d u v H t k b r textendash textemdash textquoteright textquoteleft textasciitilde textbackslash textless textgreater textbar ldots dots').split(' '));

interface Built { type: string; key: string; fields: [string, string][] }

/** The one entry of an answer, without what it may not carry. */
function build(source: ZoteroSource, warnings: string[]): Built | string {
  const parsed = parseBib(source.bibtex);
  const entry = parsed.entries[0];
  if (parsed.entries.length !== 1 || !entry || parsed.errors.length) return 'the answer is not one well-formed entry';
  if (!/^[A-Za-z]+$/.test(entry.type)) return 'the entry type is not usable';
  const fields: [string, string][] = [];
  for (const field of entry.fieldList) {
    // eslint-disable-next-line no-control-regex
    const value = field.value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    if (DROPPED.has(field.name) || LOCAL.test(value)) continue;
    if (!/^[A-Za-z][A-Za-z0-9_+:-]*$/.test(field.name) || !balancedBraces(value)) return `the field ${field.name} is not usable`;
    if (value.includes('^^') || UNSAFE.test(value)) return `the field ${field.name} holds a LaTeX command that is not allowed`;
    for (const [, command] of value.matchAll(/\\([A-Za-z]+)/g)) {
      if (!USUAL.has(command!)) warnings.push(`${source.itemKey}: check the command \\${command} in ${field.name}`);
    }
    fields.push([field.name, value]);
  }
  return { type: entry.type, key: entry.key, fields };
}

/** FNV-1a: tells whether fields changed, not who changed them. */
function hash(type: string, fields: readonly (readonly [string, string])[]): string {
  const text = JSON.stringify([
    type.toLowerCase(),
    fields.filter(([name]) => name !== LINK).map(([name, value]) => [name, value.replace(/\s+/g, ' ').trim()]).sort(),
  ]);
  let h = 0xcbf29ce484222325n;
  for (const c of text) h = BigInt.asUintN(64, (h ^ BigInt(c.codePointAt(0)!)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

const entryHash = (entry: BibEntry) => hash(entry.type, entry.fieldList.map((f) => [f.name, f.value] as const));

/** The entry as written to the file, with its link, and the hash of its content. */
function write(built: Built, key: string, source: ZoteroSource, eol: string): { text: string; hash: string } {
  const plain = formatEntry(built.type, key, built.fields, eol);
  const h = entryHash(parseBib(plain).entries[0]!);
  const link = `${source.library}/${source.itemKey}/${source.format}/${h}`;
  return { text: formatEntry(built.type, key, [...built.fields, [LINK, link]], eol), hash: h };
}

const linkOf = (entry: BibEntry) => LINK_VALUE.exec(entry.fields[LINK] ?? '');
const doiOf = (value: string | undefined) => (value ?? '').trim().toLowerCase().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/, '');
const titleOf = (value: string | undefined) => (value ?? '').replace(/\\[A-Za-z]+|[^\p{L}\p{N}]/gu, '').toLowerCase();
const eolOf = (source: string) => (source.includes('\r\n') ? '\r\n' : '\n');

export function zoteroLinks(bibTexts: ReadonlyMap<string, string>): ZoteroLink[] {
  return [...bibTexts].flatMap(([path, text]) =>
    parseBib(text).entries.flatMap((entry) => {
      const m = linkOf(entry);
      return m ? [{ path, key: entry.key, library: m[1]!, itemKey: m[2]!, format: m[3] as ZoteroLink['format'] }] : [];
    }));
}

export function planZoteroAdd(bibTexts: ReadonlyMap<string, string>, targetPath: string, items: readonly ZoteroSource[]): ZoteroAddPlan {
  const plan: ZoteroAddPlan = { keys: [], append: '', added: [], reused: [], warnings: [], refused: [] };
  const target = bibTexts.get(targetPath) ?? '';
  const known = [...bibTexts.values()].flatMap((text) => parseBib(text).entries);
  const taken = new Set(known.map((e) => e.key.toLowerCase()));
  const blocks: string[] = [];
  for (const item of items) {
    const built = build(item, plan.warnings);
    if (typeof built === 'string') { plan.refused.push({ itemKey: item.itemKey, reason: built }); continue; }
    const field = (name: string) => built.fields.find(([n]) => n === name)?.[1];
    const doi = doiOf(field('doi'));
    // The same Zotero item, else the same DOI, else the same key for the same title.
    const found =
      known.find((e) => { const m = linkOf(e); return m?.[1] === item.library && m[2] === item.itemKey; }) ??
      (doi ? known.find((e) => doiOf(e.fields.doi) === doi) : undefined) ??
      known.find((e) => e.key === (item.citationKey ?? built.key) && titleOf(e.fields.title) !== '' && titleOf(e.fields.title) === titleOf(field('title')));
    if (found) {
      plan.keys.push(found.key);
      plan.reused.push(found.key);
      continue;
    }
    const wanted = [item.citationKey, built.key].find((k): k is string => !!k && validKey(k)) ?? `zotero${item.itemKey}`;
    let key = wanted;
    for (let n = 0; taken.has(key.toLowerCase()); n++) key = wanted + (n < 26 ? String.fromCharCode(97 + n) : String(n));
    const { text } = write(built, key, item, '\n');
    blocks.push(text);
    taken.add(key.toLowerCase());
    known.push(parseBib(text).entries[0]!);
    plan.keys.push(key);
    plan.added.push(key);
  }
  if (blocks.length) plan.append = appendEntry(target, blocks.join('\n\n'))[0]!.insert;
  return plan;
}

/** What differs from Zotero. `updated` entries were not edited since they were written; `conflict` ones were. */
export function planZoteroRefresh(bibTexts: ReadonlyMap<string, string>, items: readonly ZoteroSource[]): { changes: ZoteroChange[]; warnings: string[] } {
  const warnings: string[] = [];
  const changes: ZoteroChange[] = [];
  for (const [path, text] of bibTexts) {
    for (const entry of parseBib(text).entries) {
      const m = linkOf(entry);
      if (!m) continue;
      const link = { path, key: entry.key, library: m[1]!, itemKey: m[2]!, format: m[3] as ZoteroLink['format'] };
      const at = { before: text.slice(entry.from, entry.to), from: entry.from, to: entry.to };
      const item = items.find((i) => i.library === link.library && i.itemKey === link.itemKey && i.format === link.format);
      const built = item && build(item, warnings);
      if (!item || !built || typeof built === 'string') {
        if (typeof built === 'string') warnings.push(`${entry.key}: ${built}`);
        changes.push({ ...link, ...at, status: 'missing', after: '' });
        continue;
      }
      const next = write(built, entry.key, item, eolOf(text));
      const now = entryHash(entry);
      const status = next.hash === m[4] || now === next.hash ? 'current' : now === m[4] ? 'updated' : 'conflict';
      changes.push({ ...link, ...at, status, after: status === 'current' ? '' : next.text });
    }
  }
  return { changes, warnings };
}
