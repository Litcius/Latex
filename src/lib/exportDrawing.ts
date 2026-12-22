/** Saves a preview as SVG or PNG into the project's `exports` folder. */
import { errorCode } from '../platform/backend';
import { backend } from '../platform/platform';
import { projectId, refreshTree } from '../state/project';
import { bytesToBase64 } from './base64';

export const svgSource = (svg: SVGSVGElement): string => new XMLSerializer().serializeToString(svg);

async function pngBytes(svg: SVGSVGElement): Promise<Uint8Array> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgSource(svg))}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width * 3;
  canvas.height = image.height * 3;
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]!), (c) => c.charCodeAt(0));
}

/** Writes beside earlier exports without replacing them; returns the path. */
export async function exportDrawing(svg: SVGSVGElement, stem: string, type: 'svg' | 'png'): Promise<string> {
  const bytes = type === 'svg' ? new TextEncoder().encode(svgSource(svg)) : await pngBytes(svg);
  const id = projectId();
  await backend().call('fsCreateDir', { projectId: id, path: 'exports' }).catch(() => undefined);
  for (let n = 1; ; n++) {
    const path = `exports/${stem}${n > 1 ? `-${n}` : ''}.${type}`;
    try {
      await backend().call('fsWriteBinary', { projectId: id, path, base64: bytesToBase64(new Uint8Array(bytes)), overwrite: false });
      await refreshTree();
      return path;
    } catch (e) {
      if (errorCode(e) !== 'exists' || n > 99) throw e;
    }
  }
}
