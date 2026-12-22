import { applyEdits, type TextEdit } from '@litcius/latex-model';

/** The one owner of a document's text. Monaco implements this in the app. */
export interface TextBuffer {
  getText(): string;
  /** Changes with every edit and returns to earlier values on undo. */
  version(): number;
  /** Replaces the content as an undoable edit, keeping the cursor where possible. */
  replaceAll(text: string): void;
  /** Applies edits expressed against the current text as one undo step. */
  applyEdits(edits: readonly TextEdit[]): void;
  onChange(listener: () => void): () => void;
  dispose(): void;
}

export type BufferFactory = (text: string, path: string) => TextBuffer;

export const createMemoryBuffer: BufferFactory = (initial) => {
  let text = initial;
  let version = 1;
  const listeners = new Set<() => void>();
  const buffer: TextBuffer = {
    getText: () => text,
    version: () => version,
    replaceAll(next) {
      if (next === text) return;
      text = next;
      version++;
      listeners.forEach((l) => l());
    },
    applyEdits(edits) {
      buffer.replaceAll(applyEdits(text, edits));
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => listeners.clear(),
  };
  return buffer;
};
