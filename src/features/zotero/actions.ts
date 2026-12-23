/** Citing from Zotero and writing its entries, through the existing bibliography and editor buffers. */
import { citationCommand, citeAt, index, planZoteroAdd, planZoteroRefresh, type ZoteroChange } from '@litcius/latex-model';
import { msg, type MessageKey, t, tMessage } from '../../i18n';
import { editFile } from '../../lib/editFiles';
import { cursorTarget, editTarget } from '../../lib/insertAtCursor';
import { errorMessage, toBackendError } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { ZoteroItem, ZoteroRef, ZoteroStatus } from '../../platform/types';
import { projectId, refreshTree } from '../../state/project';
import { sourceTexts } from '../../state/sources';
import { useUi } from '../../state/ui';
import { bibPaths } from '../references/library';

export type ZoteroState = ZoteroStatus['state'];

/** What the person can do, per state. */
export const STATE_WORDS: Record<ZoteroState, MessageKey> = {
  ready: msg('Zotero is connected.'),
  notRunning: msg('Zotero is not running. Start Zotero, then try again.'),
  notAllowed: msg('Zotero does not allow access. In Zotero, open Settings, Advanced, turn on “Allow other applications on this computer to communicate with Zotero”, then try again.'),
  unsupported: msg('This Zotero has no local API. Update to Zotero 7 or later.'),
  error: msg('Zotero could not be read.'),
};

export function failure(e: unknown): { state: ZoteroState; message: string } {
  const b = toBackendError(e);
  const reason = (b.detail as { reason?: unknown } | undefined)?.reason;
  const state = typeof reason === 'string' && Object.hasOwn(STATE_WORDS, reason) ? (reason as ZoteroState) : 'error';
  return { state, message: state === 'error' ? `${t(STATE_WORDS.error)} ${tMessage(errorMessage(e))}` : t(STATE_WORDS[state]) };
}

const formatOf = (sources: Iterable<string>): 'bibtex' | 'biblatex' =>
  [...sources].some((s) => index(s, '').packages.some((p) => p.name === 'biblatex')) ? 'biblatex' : 'bibtex';

/** The .bib file a new entry goes to: one the document loads, else the first one. */
function targetBib(sources: ReadonlyMap<string, string>, files: string[]): string | null {
  const named = [...sources].flatMap(([path, s]) => index(s, path).bibliographies.map((b) => b.path.replace(/^\.\//, '').replace(/\.bib$/i, '')));
  return files.find((f) => named.some((n) => `/${f.replace(/\.bib$/i, '')}`.endsWith(`/${n}`))) ?? files[0] ?? null;
}

/** Cites the items at the cursor, adding the entries the project does not have. False: nothing was cited. */
export async function citeZotero(refs: readonly ZoteroRef[]): Promise<boolean> {
  const notify = useUi.getState().notify;
  if (!cursorTarget()) return false;
  try {
    const sources = await sourceTexts(['tex', 'sty', 'cls']);
    const reply = await backend().call('zoteroItems', { items: refs.map(({ library, itemKey }) => ({ library, itemKey })), format: formatOf(sources.values()) });
    const items = refs.flatMap((r) => reply.items.filter((i) => i.library === r.library && i.itemKey === r.itemKey));
    const bibs = await sourceTexts(['bib']);
    const existing = targetBib(sources, bibPaths(bibs));
    const path = existing ?? 'references.bib';
    let plan = planZoteroAdd(bibs, path, items);
    if (plan.keys.length === 0) {
      notify([t('Nothing was cited: Zotero gave no usable entry.'), ...plan.refused.map((r) => t('Item {key} was not added: {reason}.', { key: r.itemKey, reason: tMessage(r.reason) }))].join(' '), 'error');
      return false;
    }
    if (plan.append) {
      if (existing === null) {
        await backend().call('fsWriteText', { projectId: projectId(), path, text: plan.append, baseRev: null });
        await refreshTree();
      } else if (!(await editFile(path, (text) => {
        // planned again against the text as it is now
        plan = planZoteroAdd(new Map(bibs).set(path, text), path, items);
        return plan.append ? [{ from: text.length, to: text.length, insert: plan.append }] : [];
      }))) return false;
    }
    const target = cursorTarget();
    if (!target) return false;
    const edits = citeAt(target.text, target.cursor, plan.keys, citationCommand([...sources.values()]));
    if (edits.length) editTarget(target, edits);
    const said = [
      edits.length ? t('Cited {keys}.', { keys: plan.keys.join(', ') }) : t('Already cited here: {keys}.', { keys: plan.keys.join(', ') }),
      plan.added.length ? t('Added to {path}: {keys}. Undo takes back the citation; the entry stays in that file.', { path, keys: plan.added.join(', ') }) : t('The bibliography already had the entry.'),
      existing === null && plan.added.length ? t('Created references.bib. Add it to your document with \\bibliography or \\addbibresource.') : '',
    ];
    const problems = [
      ...reply.missing.map((m) => t('Zotero no longer has item {key}.', { key: m.itemKey })),
      ...plan.refused.map((r) => t('Item {key} was not added: {reason}.', { key: r.itemKey, reason: tMessage(r.reason) })),
      ...plan.warnings,
    ];
    notify([...said.filter(Boolean), ...problems].join(' '), problems.length ? 'error' : undefined);
    return true;
  } catch (e) {
    notify(failure(e).message, 'error');
    return false;
  }
}

export interface Update { items: ZoteroItem[]; changes: ZoteroChange[]; warnings: string[] }

/** Asks Zotero about every entry that came from it. Changes nothing. */
export async function planUpdate(refs: readonly { library: string; itemKey: string; format: 'bibtex' | 'biblatex' }[], bibs: ReadonlyMap<string, string>): Promise<Update> {
  const items: ZoteroItem[] = [];
  for (const format of ['bibtex', 'biblatex'] as const) {
    const wanted = refs.filter((r) => r.format === format).map(({ library, itemKey }) => ({ library, itemKey }));
    if (wanted.length) items.push(...(await backend().call('zoteroItems', { items: wanted, format })).items);
  }
  return { items, ...planZoteroRefresh(bibs, items) };
}

export const changeId = (c: ZoteroChange): string => `${c.path}\n${c.key}`;

/** Replaces the chosen entries. An entry that changed since it was shown is left alone. */
export async function applyUpdate(update: Update, chosen: ReadonlySet<string>): Promise<{ done: number; skipped: number }> {
  let done = 0;
  const wanted = update.changes.filter((c) => c.after && chosen.has(changeId(c)));
  for (const path of new Set(wanted.map((c) => c.path))) {
    await editFile(path, (text) => {
      const now = planZoteroRefresh(new Map([[path, text]]), update.items).changes;
      const edits = wanted.filter((c) => c.path === path).flatMap((c) => {
        const same = now.find((n) => n.key === c.key && n.before === c.before);
        return same?.after ? [{ from: same.from, to: same.to, insert: same.after }] : [];
      });
      done += edits.length;
      return edits;
    });
  }
  return { done, skipped: wanted.length - done };
}
