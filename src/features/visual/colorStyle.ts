import type { Rgb } from '@litcius/latex-model';

const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

/** The colour moved towards black or white until it can be read on a page of that luminance. */
function readable(color: Rgb, page: number, least: number): string {
  const towards = page > 0.5 ? 0 : 1;
  let out = color;
  for (let i = 1; i <= 20 && contrast(luminance(out), page) < least; i++) out = color.map((v) => v + (towards - v) * (i / 20)) as Rgb;
  return css(out);
}

/** Custom properties for the light and the dark theme; the source keeps the colour it names. */
export const colorStyle = (color: Rgb): string => `--tc-light:${readable(color, 1, 3)};--tc-dark:${readable(color, 0.012, 4.5)}`;
