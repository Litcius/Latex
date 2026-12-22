import { loadPdfDocument } from './pdfjs';

/** Prints through the webview by laying each page out as an image. */
export async function printPdf(data: Uint8Array): Promise<void> {
  const task = loadPdfDocument(data);
  const doc = await task.promise;
  const root = document.createElement('div');
  root.id = 'print-root';
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 150 / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      const image = new Image();
      image.src = canvas.toDataURL('image/png');
      await image.decode();
      root.append(image);
    }
    document.body.append(root);
    const done = () => root.remove();
    window.addEventListener('afterprint', done, { once: true });
    window.print();
  } finally {
    void task.destroy();
  }
}
