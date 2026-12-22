import { index, outline, type OutlineItem } from '@litcius/latex-model';
import { dirname, joinPath } from '../../lib/paths';

export interface OutlineEntry extends OutlineItem { path: string; line: number }

/** The outline of `start`, expanding \input and \include in document order. */
export function projectOutline(texts: ReadonlyMap<string, string>, start: string): OutlineEntry[] {
  const seen = new Set<string>();
  const base = dirname(start);
  const walk = (path: string): OutlineEntry[] => {
    const text = texts.get(path);
    if (text === undefined || seen.has(path)) return [];
    seen.add(path);
    const items = outline(text).map((item) => ({ from: item.from, child: null as string | null, item }));
    const includes = index(text, path).includes.map((inc) => {
      const child = [inc.path, `${inc.path}.tex`]
        .flatMap((p) => [joinPath(base, p), p])
        .find((p) => texts.has(p)) ?? null;
      return { from: inc.from, child, item: null };
    });
    return [...items, ...includes].sort((a, b) => a.from - b.from).flatMap((e) =>
      e.item ? [{ ...e.item, path, line: text.slice(0, e.from).split('\n').length }] : e.child ? walk(e.child) : []);
  };
  return walk(start);
}
