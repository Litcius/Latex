import { create } from 'zustand';
import { errorMessage } from '../platform/backend';
import { openDocument } from './documents';
import { useUi } from './ui';
import { t } from '../i18n';

export type EditorAction = 'format' | 'comment' | 'bold' | 'italic' | 'math' | 'find' | 'definition' | 'references';

export interface Reveal { docId: number; line: number; column: number; nonce: number }

interface EditorState {
  cursor: { line: number; column: number };
  reveal: Reveal | null;
  /** Installed by the mounted editor. */
  run: ((action: EditorAction) => void) | null;
}

export const useEditor = create<EditorState>()(() => ({ cursor: { line: 1, column: 1 }, reveal: null, run: null }));

let nonce = 0;

export const runEditorAction = (action: EditorAction): void => useEditor.getState().run?.(action);

export async function revealSource(path: string, line: number, column = 1): Promise<void> {
  try {
    const doc = await openDocument(path);
    if (doc) useEditor.setState({ reveal: { docId: doc.id, line, column, nonce: ++nonce } });
  } catch (e) {
    useUi.getState().notify(t('Cannot open {path}: {error}', { path, error: errorMessage(e) }), 'error');
  }
}
