/** The one owner of a document's text. Monaco implements this in the app. */
export interface TextBuffer {
  getText(): string;
  /** Changes with every edit and returns to earlier values on undo. */
  version(): number;
  /** Replaces the content as an undoable edit, keeping the cursor where possible. */
  replaceAll(text: string): void;
  onChange(listener: () => void): () => void;
  dispose(): void;
}

export type BufferFactory = (text: string, path: string) => TextBuffer;

export const createMemoryBuffer: BufferFactory = (initial) => {
  let text = initial;
  let version = 1;
  const listeners = new Set<() => void>();
  return {
    getText: () => text,
    version: () => version,
    replaceAll(next) {
      if (next === text) return;
      text = next;
      version++;
      listeners.forEach((l) => l());
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => listeners.clear(),
  };
};
