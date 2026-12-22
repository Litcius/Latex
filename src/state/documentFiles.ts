import { backend } from '../platform/platform';
import { isWithin, remapPath } from '../lib/paths';
import {
  autosave, closeDocument, type Doc, getDoc, patch, projectId, queue, recoveryTimer, saveDocument, saveRecovery,
  scheduleAutosave, useDocuments,
} from './documentCore';

/** Holds saves of every document under `path` while `change` alters the file system. */
async function whileSuspended(path: string, change: (affected: Doc[]) => Promise<void>): Promise<void> {
  const affected = useDocuments.getState().docs.filter((d) => isWithin(d.path, path));
  for (const d of affected) {
    autosave.cancel(d.id);
    recoveryTimer.cancel(d.id);
    patch(d.id, { suspended: true });
  }
  await Promise.all(affected.map((d) => queue.idle(d.id)));
  try {
    await change(affected);
  } finally {
    for (const d of affected) {
      if (!getDoc(d.id)) continue;
      patch(d.id, { suspended: false });
      if (getDoc(d.id)?.dirty) {
        void saveRecovery(d.id);
        scheduleAutosave(d.id);
      }
    }
  }
}

export async function renamePath(from: string, to: string): Promise<void> {
  await Promise.all(
    useDocuments.getState().docs.filter((d) => isWithin(d.path, from) && d.dirty).map((d) => saveDocument(d.id)),
  );
  await whileSuspended(from, async (affected) => {
    await backend().call('fsRename', { projectId, from, to });
    for (const d of affected) {
      patch(d.id, { path: remapPath(d.path, from, to) });
      await backend().call('recoveryDiscard', { projectId, path: d.path }).catch(() => undefined);
    }
  });
}

export async function deletePath(path: string): Promise<void> {
  await whileSuspended(path, async (affected) => {
    await backend().call('fsDelete', { projectId, path });
    for (const d of affected) {
      closeDocument(d.id);
      await backend().call('recoveryDiscard', { projectId, path: d.path }).catch(() => undefined);
    }
  });
}
