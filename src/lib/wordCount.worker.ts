import { documentStats } from '@litcius/latex-model';

self.onmessage = (e: MessageEvent<{ id: number; text: string }>) => {
  self.postMessage({ id: e.data.id, words: documentStats(e.data.text).words });
};
