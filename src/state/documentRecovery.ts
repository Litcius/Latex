import { errorCode } from '../platform/backend';
import { backend } from '../platform/platform';
import type { RecoveryEntry } from '../platform/types';
import {
  activate, addDoc, type Doc, findDoc, getBuffer, openDocument, patch, projectId, saveRecovery, scheduleAutosave,
  useDocuments,
} from './documentCore';

export async function loadRecovery(): Promise<void> {
  const project = projectId;
  const found = await backend().call('recoveryList', { projectId });
  const pending: RecoveryEntry[] = [];
  for (const entry of found) {
    const disk = await backend().call('fsReadText', { projectId, path: entry.path }).catch(() => null);
    if (disk && disk.text === entry.text) {
      await backend().call('recoveryDiscard', { projectId, path: entry.path }).catch(() => undefined);
    } else {
      pending.push(entry);
    }
  }
  if (project === projectId) useDocuments.setState({ recovery: pending });
}

export async function resolveRecovery(entry: RecoveryEntry, choice: 'restore' | 'discard'): Promise<void> {
  if (choice === 'restore') {
    let doc: Doc | null;
    try {
      doc = await openDocument(entry.path);
    } catch (e) {
      if (errorCode(e) !== 'notFound') throw e;
      doc = addDoc(entry.path, 'text', '', null, 'utf-8');
      patch(doc.id, { deleted: true });
      activate(doc.id);
    }
    useDocuments.setState((s) => ({ recovery: s.recovery.filter((r) => r.path !== entry.path) }));
    if (doc) {
      getBuffer(doc.id)?.replaceAll(entry.text);
      await saveRecovery(doc.id);
    }
    return;
  }
  useDocuments.setState((s) => ({ recovery: s.recovery.filter((r) => r.path !== entry.path) }));
  await backend().call('recoveryDiscard', { projectId, path: entry.path }).catch(() => undefined);
  const open = findDoc(entry.path);
  if (open) scheduleAutosave(open.id);
}
