/** Which visual builder is open, and on what. */
import { insertionPoint, objectAt, type VisualKind, type VisualObject } from '@litcius/latex-model';
import { create } from 'zustand';
import { activeDoc, getBuffer } from './documents';
import { useEditor } from './editor';
import { useUi } from './ui';
import { t } from '../i18n';

export interface BuilderRequest {
  kind: VisualKind;
  docId: number;
  path: string;
  /** the buffer when the builder opened; everything the builder computes is against this */
  text: string;
  /** the object being edited, or null when a new one is inserted */
  object: VisualObject | null;
  cursor: number;
  nonce: number;
}

export const useBuilder = create<{ request: BuilderRequest | null }>()(() => ({ request: null }));

export const closeBuilder = (): void => useBuilder.setState({ request: null });

function offsetOf(text: string, line: number, column: number): number {
  let at = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return Math.min(text.length, at + column - 1);
}

let nonce = 0;

function context() {
  const doc = activeDoc();
  const buffer = doc && getBuffer(doc.id);
  if (!doc || !buffer || !/\.(tex|ltx|tikz)$/i.test(doc.path)) {
    useUi.getState().notify(t('Open a LaTeX source file first.'), 'error');
    return null;
  }
  return { doc, text: buffer.getText() };
}

/** Opens a builder for a new object at the cursor. */
export function openNewBuilder(kind: VisualKind): void {
  const found = context();
  if (!found) return;
  const { line, column } = useEditor.getState().cursor;
  const cursor = offsetOf(found.text, line, column);
  useBuilder.setState({
    request: { kind, docId: found.doc.id, path: found.doc.path, text: found.text, object: null, cursor, nonce: ++nonce },
  });
}

/** Opens the builder for the object at `offset` (default: the cursor). */
export function openVisualEditor(offset?: number): void {
  const found = context();
  if (!found) return;
  const { line, column } = useEditor.getState().cursor;
  const cursor = offset ?? offsetOf(found.text, line, column);
  const object = objectAt(found.text, cursor);
  if (!object) {
    useUi.getState().notify(t('Put the cursor inside a table, equation, figure, plot or diagram to edit it visually.'));
    return;
  }
  useBuilder.setState({
    request: { kind: object.kind, docId: found.doc.id, path: found.doc.path, text: found.text, object, cursor, nonce: ++nonce },
  });
}

export const insertionNote = (request: BuilderRequest, block: boolean): string | null => {
  if (request.object) return null;
  const { moved } = insertionPoint(request.text, request.cursor, block);
  if (moved === 'preamble') return t('The cursor is in the preamble, so this is inserted at the start of the document.');
  if (moved === 'end') return t('The cursor is after \\end{document}, so this is inserted just before it.');
  if (moved === 'inside') return t('The cursor is inside another table, figure or formula, so this is inserted after it.');
  return null;
};
