import { discardAndClose, closeDocument, getDoc, saveDocument } from './documents';
import { useSettings } from './settings';
import { ask } from './ui';

/** Closes a tab, saving or asking about unsaved changes first. */
export async function requestClose(id: number): Promise<void> {
  const doc = getDoc(id);
  if (!doc) return;
  if (!doc.dirty) return closeDocument(id);
  if (useSettings.getState().autosave && (await saveDocument(id))) return closeDocument(id);
  const answer = await ask({
    title: 'Close unsaved file?',
    message: `${doc.path} has changes that are not saved.`,
    choices: [
      { id: 'discard', label: 'Discard changes', tone: 'danger' },
      { id: 'cancel', label: 'Cancel' },
      { id: 'save', label: 'Save', tone: 'primary' },
    ],
  });
  if (answer?.choice === 'discard') await discardAndClose(id);
  else if (answer?.choice === 'save' && (await saveDocument(id, { explicit: true }))) closeDocument(id);
}
