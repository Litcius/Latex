/** Renders only the blocks near the viewport; heights are measured once shown. */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const OVERSCAN = 900;

export function useVirtual(scroller: RefObject<HTMLDivElement | null>, keys: string[], estimate: (index: number) => number) {
  const heights = useRef(new Map<string, number>());
  const [view, setView] = useState({ top: 0, height: 900 });
  const [measured, setMeasured] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);

  if (!observer.current && typeof ResizeObserver !== 'undefined') {
    observer.current = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        const height = node.offsetHeight;
        if (height && heights.current.get(node.dataset.key!) !== height) {
          heights.current.set(node.dataset.key!, height);
          changed = true;
        }
      }
      if (changed) setMeasured((n) => n + 1);
    });
  }

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const update = () => setView({ top: node.scrollTop, height: node.clientHeight || 900 });
    update();
    node.addEventListener('scroll', update, { passive: true });
    // a taller window shows more blocks without anyone scrolling
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    resized?.observe(node);
    return () => {
      node.removeEventListener('scroll', update);
      resized?.disconnect();
    };
  }, [scroller]);

  useEffect(() => () => observer.current?.disconnect(), []);

  const offsets = useMemo(() => {
    void measured;
    const out = new Float64Array(keys.length + 1);
    for (let i = 0; i < keys.length; i++) out[i + 1] = out[i]! + (heights.current.get(keys[i]!) ?? estimate(i));
    return out;
  }, [keys, estimate, measured]);

  const find = (y: number) => {
    let lo = 0;
    let hi = keys.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1]! < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const start = keys.length ? find(view.top - OVERSCAN) : 0;
  const end = keys.length ? find(view.top + view.height + OVERSCAN) + 1 : 0;

  const measure = useCallback((node: HTMLElement | null) => {
    if (node) observer.current?.observe(node);
  }, []);

  const reveal = useCallback((index: number) => {
    const node = scroller.current;
    if (!node) return;
    const top = offsets[index]!;
    if (top < node.scrollTop || offsets[index + 1]! > node.scrollTop + node.clientHeight) {
      node.scrollTop = Math.max(0, top - node.clientHeight / 3);
    }
  }, [offsets, scroller]);

  return { start, end, before: offsets[start] ?? 0, after: (offsets[keys.length] ?? 0) - (offsets[end] ?? 0), measure, reveal };
}
