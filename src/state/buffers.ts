import { applyEdits, type TextEdit } from '@litcius/latex-model';

/** The one owner of a document's text. Monaco implements this in the app. */
export interface TextBuffer {
  getText(): string;
  /** Changes with every edit and returns to earlier values on undo. */
  version(): number;
  /** Replaces the content as an undoable edit, keeping the cursor where possible. */
  replaceAll(text: string): void;
  /**
   * Applies edits expressed against the current text as one undo step. Consecutive calls with the
   * same `group`, with nothing in between, share that step (typing outside the source editor).
   */
  applyEdits(edits: readonly TextEdit[], group?: string): void;
  undo(): void;
  redo(): void;
  onChange(listener: () => void): () => void;
  dispose(): void;
}

export type BufferFactory = (text: string, path: string) => TextBuffer;

export const createMemoryBuffer: BufferFactory = (initial) => {
  let text = initial;
  let version = 1;
  const listeners = new Set<() => void>();
  const past: { text: string; version: number }[] = [];
  let future: { text: string; version: number }[] = [];
  let latest = version;
  let open: { group: string; version: number } | null = null;
  const set = (state: { text: string; version: number }) => {
    ({ text, version } = state);
    open = null;
    listeners.forEach((l) => l());
  };
  const buffer: TextBuffer = {
    getText: () => text,
    version: () => version,
    replaceAll(next) {
      if (next === text) return;
      past.push({ text, version });
      future = [];
      set({ text: next, version: ++latest });
    },
    applyEdits(edits, group) {
      const joined = !!group && open?.group === group && open.version === version;
      const before = past.length;
      buffer.replaceAll(applyEdits(text, edits));
      if (joined && past.length > before) past.pop();
      open = group ? { group, version } : null;
    },
    undo() {
      const state = past.pop();
      if (!state) return;
      future.push({ text, version });
      set(state);
    },
    redo() {
      const state = future.pop();
      if (!state) return;
      past.push({ text, version });
      set(state);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => listeners.clear(),
  };
  return buffer;
};
