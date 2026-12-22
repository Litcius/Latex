// The legacy build runs on the older WebKit found in some system webviews.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export { TextLayer };
export type { PDFDocumentProxy };

/** Everything PDF.js needs is served by the app itself (see vite.config.ts). */
export function loadPdfDocument(data: Uint8Array) {
  const base = new URL('pdfjs/', document.baseURI).href;
  return getDocument({
    data: data.slice(), // PDF.js transfers the buffer to its worker.
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    enableXfa: false,
  });
}
