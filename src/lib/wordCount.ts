/** Word count off the main thread: it reads the whole document, which must not delay typing. */
import { documentStats } from '@litcius/latex-model';

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (words: number) => void>();

export function countWords(text: string): Promise<number> {
  if (typeof Worker === 'undefined') return Promise.resolve(documentStats(text).words);
  if (!worker) {
    worker = new Worker(new URL('./wordCount.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; words: number }>) => {
      pending.get(e.data.id)?.(e.data.words);
      pending.delete(e.data.id);
    };
  }
  const id = ++nextId;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker!.postMessage({ id, text });
  });
}
