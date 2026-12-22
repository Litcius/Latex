/** Natural sizes of images as pdfTeX sees them, and crops in its `trim` units (bp). */

export interface Size { width: number; height: number }
/** fractions of the source image cut from each side */
export interface Crop { left: number; bottom: number; right: number; top: number }

export const NO_CROP: Crop = { left: 0, bottom: 0, right: 0, top: 0 };

/** pdfTeX assumes 72 dpi for images that state no resolution. */
const DEFAULT_DPI = 72;

export interface PixelImage { width: number; height: number; dpiX: number; dpiY: number }

export function readPng(bytes: Uint8Array): PixelImage | null {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = { width: view.getUint32(16), height: view.getUint32(20), dpiX: DEFAULT_DPI, dpiY: DEFAULT_DPI };
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IDAT') break;
    // unit 1 is pixels per metre
    if (type === 'pHYs' && length === 9 && bytes[at + 16] === 1) {
      out.dpiX = Math.round(view.getUint32(at + 8) * 0.0254) || DEFAULT_DPI;
      out.dpiY = Math.round(view.getUint32(at + 12) * 0.0254) || DEFAULT_DPI;
    }
    at += 12 + length;
  }
  return out;
}

export function readJpeg(bytes: Uint8Array): PixelImage | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let dpiX = DEFAULT_DPI;
  let dpiY = DEFAULT_DPI;
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    const length = view.getUint16(at + 2);
    if (marker === 0xe0 && String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'JFIF') {
      const unit = bytes[at + 11];
      const factor = unit === 1 ? 1 : unit === 2 ? 2.54 : 0;
      if (factor) {
        dpiX = Math.round(view.getUint16(at + 12) * factor) || DEFAULT_DPI;
        dpiY = Math.round(view.getUint16(at + 14) * factor) || DEFAULT_DPI;
      }
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7), dpiX, dpiY };
    }
    at += 2 + length;
  }
  return null;
}

export const bpSize = (image: PixelImage): Size => ({ width: (image.width * 72) / image.dpiX, height: (image.height * 72) / image.dpiY });

const UNITS: Record<string, number> = { bp: 1, '': 1, pt: 72 / 72.27, mm: 72 / 25.4, cm: 72 / 2.54, in: 72 };

/** `trim` is "left bottom right top"; null when it uses units that depend on the document. */
export function cropFromTrim(trim: string | null, size: Size): Crop | null {
  if (!trim) return NO_CROP;
  const values = trim.trim().split(/\s+/).map((v) => {
    const m = /^(-?\d*\.?\d+)([a-z]*)$/.exec(v);
    return m && Object.hasOwn(UNITS, m[2]!) ? Number(m[1]) * UNITS[m[2]!]! : NaN;
  });
  if (values.length !== 4 || values.some(Number.isNaN)) return null;
  const [left, bottom, right, top] = values as [number, number, number, number];
  return { left: left / size.width, bottom: bottom / size.height, right: right / size.width, top: top / size.height };
}

const tidy = (n: number) => String(Math.round(n * 100) / 100);

export function trimFromCrop(crop: Crop, size: Size): string | null {
  const values = [crop.left * size.width, crop.bottom * size.height, crop.right * size.width, crop.top * size.height].map(tidy);
  return values.every((v) => v === '0') ? null : values.join(' ');
}

/** Moves one side of a crop, leaving at least 5 % of the image. */
export function moveSide(crop: Crop, side: keyof Crop, value: number): Crop {
  const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[side] as keyof Crop;
  return { ...crop, [side]: Math.max(0, Math.min(value, 0.95 - Math.max(0, crop[opposite]))) };
}
