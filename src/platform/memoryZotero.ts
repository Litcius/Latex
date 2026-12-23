/** Zotero of the in-memory backend: what a test sets, or not running. */
import { BackendError } from './backend';
import type { OpArgs, OpResult, ZoteroHit, ZoteroItem, ZoteroOperations, ZoteroStatus } from './types';

export interface MemoryZotero { status?: ZoteroStatus; hits?: ZoteroHit[]; items?: ZoteroItem[] }

export function memoryZotero(state: () => MemoryZotero): { [N in keyof ZoteroOperations]: (args: OpArgs<N>) => OpResult<N> } {
  const status = (): ZoteroStatus => state().status ?? { state: 'notRunning', betterBibtex: false, message: 'Zotero is not running.' };
  const ready = () => {
    const { state: now, message } = status();
    if (now !== 'ready') throw new BackendError('io', message, { reason: now });
  };
  return {
    zoteroStatus: status,
    zoteroSearch: ({ query }) => {
      ready();
      const q = query.toLowerCase();
      return { items: (state().hits ?? []).filter((h) => `${h.title} ${h.creators} ${h.year}`.toLowerCase().includes(q)), truncated: false };
    },
    zoteroItems: ({ items }) => {
      ready();
      const found = items.map((w) => (state().items ?? []).find((i) => i.library === w.library && i.itemKey === w.itemKey));
      return { items: found.filter((i) => i !== undefined), missing: items.filter((_, n) => !found[n]) };
    },
  };
}
