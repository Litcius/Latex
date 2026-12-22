import type { TextEdit } from '@litcius/latex-model';
import { activeDoc, getBuffer } from '../state/documents';
import { useEditor } from '../state/editor';
import { useUi } from '../state/ui';
import { t } from '../i18n';

export interface Target { docId: number; path: string; text: string; cursor: number }

function offsetOf(text: string, line: number, column: number): number {
  let at = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return Math.min(text.length, at + column - 1);
}

/** The LaTeX file being edited and where its cursor is, or null with an explanation. */
export function cursorTarget(): Target | null {
  const doc = activeDoc();
  const buffer = doc && getBuffer(doc.id);
  if (!doc || !buffer || !/\.(tex|ltx|tikz)$/i.test(doc.path)) {
    useUi.getState().notify(t('Open a LaTeX source file first.'), 'error');
    return null;
  }
  const text = buffer.getText();
  const { line, column } = useEditor.getState().cursor;
  return { docId: doc.id, path: doc.path, text, cursor: offsetOf(text, line, column) };
}

export function editTarget(target: Target, edits: TextEdit[]): void {
  getBuffer(target.docId)?.applyEdits(edits);
}
