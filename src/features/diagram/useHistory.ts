import { useState } from 'react';

interface History<T> { past: T[]; present: T; future: T[]; key: string | null }

/** Undo and redo. Consecutive changes with the same `key` (typing, dragging) are one step. */
export function useHistory<T>(initial: T) {
  const [state, setState] = useState<History<T>>({ past: [], present: initial, future: [], key: null });
  return {
    value: state.present,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    set: (change: (v: T) => T, key: string | null = null) => setState((h) => {
      const present = change(h.present);
      if (present === h.present) return h;
      const merge = key !== null && key === h.key;
      return { past: merge ? h.past : [...h.past.slice(-99), h.present], present, future: [], key };
    }),
    undo: () => setState((h) => (h.past.length
      ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future], key: null }
      : h)),
    redo: () => setState((h) => (h.future.length
      ? { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1), key: null }
      : h)),
  };
}
