import {
  appendEntry, type BibEntry, citationCommand, citeAt, DEFAULT_KEY_PATTERN, formatEntry, generateKey,
  type ImportedEntry, parseBib, renameKey, type TextEdit,
} from '@litcius/latex-model';
import { editFile } from '../../lib/editFiles';
import { cursorTarget, editTarget } from '../../lib/insertAtCursor';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { projectId, refreshTree } from '../../state/project';
import { sourceTexts } from '../../state/sources';
import { useUi } from '../../state/ui';
import { t } from '../../i18n';

export interface Reference { path: string; entry: BibEntry }

export const bibPaths = (texts: ReadonlyMap<string, string>): string[] =>
  [...texts.keys()].filter((p) => /\.bib$/i.test(p)).sort();

export const references = (texts: ReadonlyMap<string, string>): Reference[] =>
  bibPaths(texts).flatMap((path) => parseBib(texts.get(path)!).entries.map((entry) => ({ path, entry })));

const PATTERN_KEY = 'litcius.citeKeyPattern';
export const keyPattern = (): string => localStorage.getItem(PATTERN_KEY) || DEFAULT_KEY_PATTERN;
export const setKeyPattern = (p: string): void => localStorage.setItem(PATTERN_KEY, p);

export async function takenKeys(): Promise<string[]> {
  return references(await sourceTexts(['bib'])).map((r) => r.entry.key);
}

/** The same entry in the current text of its file (offsets move with every edit). */
function locate(text: string, ref: Reference): BibEntry {
  const same = parseBib(text).entries.filter((e) => e.key === ref.entry.key);
  const found = same.find((e) => e.from === ref.entry.from) ?? same[0];
  if (!found) throw new Error(t('the entry {key} is no longer there', { key: ref.entry.key }));
  return found;
}

export const editEntry = (ref: Reference, edits: (text: string, entry: BibEntry) => TextEdit[]): Promise<boolean> =>
  editFile(ref.path, (text) => edits(text, locate(text, ref)));

/** Appends entries, creating references.bib when the project has no bibliography yet. */
export async function addEntries(path: string | null, entries: readonly Pick<ImportedEntry, 'type' | 'key' | 'fields'>[]): Promise<boolean> {
  try {
    const blocks = entries.map((e) => formatEntry(e.type, e.key, e.fields));
    if (path === null) {
      await backend().call('fsWriteText', { projectId: projectId(), path: 'references.bib', text: `${blocks.join('\n\n')}\n`, baseRev: null });
      await refreshTree();
      useUi.getState().notify(t('Created references.bib. Add it to your document with \\bibliography or \\addbibresource.'));
      return true;
    }
    for (const block of blocks) if (!(await editFile(path, (text) => appendEntry(text, block)))) return false;
    return true;
  } catch (e) {
    useUi.getState().notify(t('Cannot add the reference: {error}', { error: errorMessage(e) }), 'error');
    return false;
  }
}

/** Gives imported entries free keys, keeping their own when possible. */
export async function withFreeKeys<T extends ImportedEntry>(entries: readonly T[], regenerate: boolean): Promise<T[]> {
  const taken = await takenKeys();
  return entries.map((e) => {
    const own = !regenerate && !taken.some((k) => k.toLowerCase() === e.key.toLowerCase());
    const key = own ? e.key : generateKey(keyPattern(), Object.fromEntries(e.fields), taken);
    taken.push(key);
    return { ...e, key };
  });
}

export async function insertCitation(key: string): Promise<void> {
  const target = cursorTarget();
  if (!target) return;
  const texts = await sourceTexts(['tex', 'sty', 'cls']);
  const edits = citeAt(target.text, target.cursor, key, citationCommand([...texts.values()]));
  if (!edits.length) return useUi.getState().notify(t('{key} is already cited here.', { key }));
  editTarget(target, edits);
}

/** The changes a rename would make, per file. */
export async function planRename(from: string, to: string): Promise<Map<string, { edits: TextEdit[]; text: string }>> {
  const texts = await sourceTexts(['tex', 'ltx', 'sty', 'cls', 'tikz', 'bib']);
  return new Map([...renameKey(texts, from, to)].map(([path, edits]) => [path, { edits, text: texts.get(path)! }]));
}

export async function applyRename(from: string, to: string): Promise<boolean> {
  const plan = await planRename(from, to);
  for (const path of plan.keys()) {
    const done = await editFile(path, (text) => renameKey(new Map([[path, text]]), from, to).get(path) ?? []);
    if (!done) return false;
  }
  return true;
}
