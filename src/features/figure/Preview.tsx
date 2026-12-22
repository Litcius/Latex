/** An image with draggable crop handles. The file itself is never modified. */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { extension } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import { loadPdfDocument } from '../pdf';
import { readImage } from './files';
import { bpSize, type Crop, moveSide, readJpeg, readPng, type Size } from './image';
import { t, tMessage } from '../../i18n';

export interface Loaded { url: string; size: Size; pixels: string }

async function load(projectId: string, path: string): Promise<Loaded> {
  const bytes = await readImage(projectId, path);
  const ext = extension(path);
  if (ext === 'pdf') {
    const task = loadPdfDocument(bytes);
    try {
      const page = await (await task.promise).getPage(1);
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, 900 / natural.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const size = { width: natural.width, height: natural.height };
      return { url: canvas.toDataURL(), size, pixels: `PDF, ${Math.round(size.width)} × ${Math.round(size.height)} bp` };
    } finally {
      void task.destroy();
    }
  }
  const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : 'image/jpeg';
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const info = ext === 'png' ? readPng(bytes) : readJpeg(bytes);
  if (info) return { url, size: bpSize(info), pixels: t('{width} × {height} px at {dpi} dpi', { width: info.width, height: info.height, dpi: info.dpiX }) };
  const image = new Image();
  image.src = url;
  await image.decode();
  return { url, size: { width: image.naturalWidth || 300, height: image.naturalHeight || 150 }, pixels: ext.toUpperCase() };
}

export function useImage(projectId: string, path: string | null): { image: Loaded | null; error: string | null } {
  const [state, setState] = useState<{ path: string | null; image: Loaded | null; error: string | null }>({ path: null, image: null, error: null });
  useEffect(() => {
    if (!path) return;
    let live = true;
    let url = '';
    load(projectId, path).then(
      (image) => {
        url = image.url;
        if (live) setState({ path, image, error: null });
        else URL.revokeObjectURL(url);
      },
      (e: unknown) => live && setState({ path, image: null, error: errorMessage(e) }),
    );
    return () => {
      live = false;
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [projectId, path]);
  return state.path === path ? state : { image: null, error: null };
}

const SIDES: (keyof Crop)[] = ['left', 'right', 'top', 'bottom'];

export function CropView({ image, crop, angle, onCrop }: {
  image: Loaded;
  /** null when the trim uses units that cannot be shown */
  crop: Crop | null;
  angle: number;
  onCrop: (crop: Crop) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const shown = crop ?? { left: 0, right: 0, top: 0, bottom: 0 };

  const fraction = (side: keyof Crop, e: PointerEvent) => {
    const box = frame.current!.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    const y = (e.clientY - box.top) / box.height;
    return { left: x, right: 1 - x, top: y, bottom: 1 - y }[side];
  };

  const keys = (side: keyof Crop) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const inward = { left: 'ArrowRight', right: 'ArrowLeft', top: 'ArrowDown', bottom: 'ArrowUp' }[side];
    const outward = { left: 'ArrowLeft', right: 'ArrowRight', top: 'ArrowUp', bottom: 'ArrowDown' }[side];
    if (e.key !== inward && e.key !== outward) return;
    e.preventDefault();
    onCrop(moveSide(shown, side, shown[side] + (e.key === inward ? step : -step)));
  };

  const percent = (n: number) => `${n * 100}%`;
  return (
    <div className="crop-stage">
      {/* rotation is previewed on the whole frame, the crop applies to the unrotated source */}
      <div
        ref={frame} className="crop-frame"
        style={{ aspectRatio: `${image.size.width} / ${image.size.height}`, width: `min(100%, ${(220 * image.size.width) / image.size.height}px)`, transform: angle ? `rotate(${-angle}deg)` : undefined }}
      >
        <img src={image.url} alt={t('Selected figure')} draggable={false} />
        <div className="crop-window" style={{ left: percent(shown.left), right: percent(shown.right), top: percent(shown.top), bottom: percent(shown.bottom) }} />
        {crop && SIDES.map((side) => (
          <div
            key={side} role="slider" tabIndex={0} className={`crop-handle crop-${side}`} aria-label={t('Crop {side}', { side: tMessage(side) })}
            aria-valuemin={0} aria-valuemax={95} aria-valuenow={Math.round(shown[side] * 100)} aria-valuetext={t('{n} % cut from the {side}', { n: Math.round(shown[side] * 100), side: tMessage(side) })}
            style={side === 'left' || side === 'right'
              ? { [side]: percent(shown[side]), top: percent((shown.top + 1 - shown.bottom) / 2) }
              : { [side]: percent(shown[side]), left: percent((shown.left + 1 - shown.right) / 2) }}
            onKeyDown={keys(side)}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              e.currentTarget.focus();
            }}
            onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && onCrop(moveSide(shown, side, fraction(side, e)))}
          />
        ))}
      </div>
    </div>
  );
}
