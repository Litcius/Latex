import type { TextEdit } from '@litcius/latex-model';
import { errorMessage } from '../platform/backend';
import { getBuffer, getDoc, openDocument } from '../state/documents';
import { useUi } from '../state/ui';

/**
 * Changes a file through its editor buffer, so that undo, autosave and conflict detection apply.
 * `edits` sees the buffer as it is at that moment. False means nothing was changed.
 */
export async function editFile(path: string, edits: (text: string) => TextEdit[]): Promise<boolean> {
  try {
    const doc = await openDocument(path, { activate: false });
    const buffer = doc && getBuffer(doc.id);
    if (!doc || !buffer) throw new Error('it is not a text file');
    if (getDoc(doc.id)?.conflict) throw new Error('it changed on disk; resolve that conflict first');
    buffer.applyEdits(edits(buffer.getText()));
    return true;
  } catch (e) {
    useUi.getState().notify(`Cannot change ${path}: ${errorMessage(e)}`, 'error');
    return false;
  }
}
