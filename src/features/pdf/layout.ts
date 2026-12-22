/** Geometry of the continuous page column. Pure. */
export interface Size { width: number; height: number }
export const GAP = 12;

export function pageTops(sizes: Size[], scale: number): { tops: number[]; total: number; width: number } {
  const tops: number[] = [];
  let y = GAP;
  let width = 0;
  for (const s of sizes) {
    tops.push(y);
    y += Math.floor(s.height * scale) + GAP;
    width = Math.max(width, Math.floor(s.width * scale));
  }
  return { tops, total: y, width };
}

/** Index of the page covering offset `y`. */
export function pageAt(tops: number[], y: number): number {
  let low = 0;
  let high = tops.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (tops[mid]! - GAP <= y) low = mid;
    else high = mid - 1;
  }
  return Math.max(0, low);
}

export function fitScale(sizes: Size[], box: Size, mode: 'width' | 'page'): number {
  const page = sizes[0];
  if (!page || box.width <= 0) return 1;
  const byWidth = (box.width - 2 * GAP) / Math.max(...sizes.map((s) => s.width));
  const scale = mode === 'width' ? byWidth : Math.min(byWidth, (box.height - 2 * GAP) / page.height);
  return Math.min(8, Math.max(0.1, scale));
}

export interface Match { page: number; index: number }

export function findMatches(pages: string[], query: string): Match[] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  return pages.flatMap((text, i) => {
    const hay = text.toLowerCase();
    const found: Match[] = [];
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
      found.push({ page: i + 1, index: at });
    }
    return found;
  });
}
