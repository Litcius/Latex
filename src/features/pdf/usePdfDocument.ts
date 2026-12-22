import { useEffect, useState } from 'react';
import type { Size } from './layout';
import { loadPdfDocument, type PDFDocumentProxy } from './pdfjs';

export interface OutlineNode { title: string; dest: unknown; items: OutlineNode[] }
export interface LoadedPdf { doc: PDFDocumentProxy; sizes: Size[]; outline: OutlineNode[] }

/** Keeps the previous document on screen until the next one is ready. */
export function usePdfDocument(data: Uint8Array): { pdf: LoadedPdf | null; error: string | null } {
  const [state, setState] = useState<{ pdf: LoadedPdf | null; error: string | null }>({ pdf: null, error: null });

  useEffect(() => {
    let cancelled = false;
    const task = loadPdfDocument(data);
    let accepted = false;
    void (async () => {
      const doc = await task.promise;
      const sizes = await Promise.all(
        Array.from({ length: doc.numPages }, async (_, i) => {
          const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
          return { width, height };
        }),
      );
      const outline = ((await doc.getOutline()) ?? []) as unknown as OutlineNode[];
      if (cancelled) return;
      accepted = true;
      setState((previous) => {
        const old = previous.pdf?.doc;
        // Pages of the old document may still be rendering this frame.
        if (old) setTimeout(() => void old.loadingTask.destroy(), 2000);
        return { pdf: { doc, sizes, outline }, error: null };
      });
    })().catch((e: unknown) => {
      if (!cancelled) setState((s) => ({ ...s, error: `This PDF cannot be displayed: ${(e as Error).message}` }));
    });
    return () => {
      cancelled = true;
      if (!accepted) void task.destroy();
    };
  }, [data]);

  return state;
}
