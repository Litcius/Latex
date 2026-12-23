import { memo, type ReactNode, useEffect, useRef, useState } from 'react';
import type { SyncRect } from '../../platform/types';
import { type PDFDocumentProxy, TextLayer } from './pdfjs';
import { t } from '../../i18n';

export interface PdfLink { rect: [number, number, number, number]; url?: string; dest?: unknown }

interface Rect { left: number; top: number; width: number; height: number; current: boolean }

/** Boxes covering `length` characters starting at `start` within the text layer. */
function matchRects(layer: TextLayer, host: HTMLElement, start: number, length: number): DOMRect[] {
  let offset = 0;
  const range = document.createRange();
  let started = false;
  for (let i = 0; i < layer.textDivs.length; i++) {
    const size = layer.textContentItemsStr[i]!.length;
    const node = layer.textDivs[i]!.firstChild;
    if (node && !started && start < offset + size) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (node && started && start + length <= offset + size) {
      range.setEnd(node, start + length - offset);
      const origin = host.getBoundingClientRect();
      return [...range.getClientRects()].map(
        (r) => new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height),
      );
    }
    offset += size;
  }
  return [];
}

export const PdfPage = memo(function PdfPage({ doc, number, scale, top, width, height, matches, queryLength, current, highlight, onLink, children }: {
  doc: PDFDocumentProxy;
  number: number;
  scale: number;
  top: number;
  width: number;
  height: number;
  /** character offsets of search matches on this page, as a comma separated list */
  matches: string;
  queryLength: number;
  current: number | null;
  highlight: SyncRect[];
  onLink: (link: PdfLink) => void;
  /** drawn above the page, in its coordinates */
  children?: ReactNode;
}) {
  const canvasHost = useRef<HTMLDivElement>(null);
  const textHost = useRef<HTMLDivElement>(null);
  const layer = useRef<TextLayer | null>(null);
  const [rendered, setRendered] = useState(0);
  const [links, setLinks] = useState<PdfLink[]>([]);
  const [rects, setRects] = useState<Rect[]>([]);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void (async () => {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      // Render off screen and swap, so a refreshed document never flashes blank.
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      if (cancelled) return;
      task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await task.promise;
      if (cancelled) return;
      canvasHost.current?.replaceChildren(canvas);
      const container = document.createElement('div');
      container.className = 'textLayer';
      const text = new TextLayer({ textContentSource: await page.getTextContent(), container, viewport });
      await text.render();
      if (cancelled) return;
      textHost.current?.replaceChildren(container);
      layer.current = text;
      const annotations = (await page.getAnnotations()) as { subtype: string; rect: number[]; url?: string; dest?: unknown }[];
      if (cancelled) return;
      setLinks(annotations
        .filter((a) => a.subtype === 'Link' && (a.url || a.dest))
        .map((a) => {
          const [x1, y1] = viewport.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as number[];
          const [x2, y2] = viewport.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as number[];
          return {
            rect: [Math.min(x1!, x2!), Math.min(y1!, y2!), Math.abs(x2! - x1!), Math.abs(y2! - y1!)],
            url: a.url, dest: a.dest,
          };
        }));
      setRendered((n) => n + 1);
    })().catch((e: unknown) => {
      if (!cancelled && (e as Error).name !== 'RenderingCancelledException') console.error(e);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, number, scale]);

  useEffect(() => {
    const host = textHost.current;
    const text = layer.current;
    if (!host || !text || !matches) return setRects([]);
    setRects(matches.split(',').map(Number).flatMap((start) =>
      matchRects(text, host, start, queryLength).map((r) => ({
        left: r.x, top: r.y, width: r.width, height: r.height, current: start === current,
      }))));
  }, [matches, queryLength, current, rendered]);

  return (
    <div
      className="pdf-page" data-page={number} data-rendered={rendered > 0 || undefined}
      style={{ top, width, height, ['--total-scale-factor' as string]: scale }}
    >
      <div className="pdf-canvas" ref={canvasHost} />
      <div ref={textHost} />
      {rects.map((r, i) => (
        <span key={i} className={`pdf-match ${r.current ? 'is-current' : ''}`} style={r} />
      ))}
      {highlight.map((r, i) => (
        <span
          key={`s${i}`} className="pdf-sync" data-testid="synctex-highlight"
          style={{ left: r.x * scale - 2, top: r.y * scale - 2, width: r.width * scale + 4, height: r.height * scale + 4 }}
        />
      ))}
      {links.map((link, i) => (
        <button
          key={`l${i}`} type="button" className="pdf-link"
          aria-label={link.url ? t('External link {url}', { url: link.url }) : t('Link within the document')}
          style={{ left: link.rect[0], top: link.rect[1], width: link.rect[2], height: link.rect[3] }}
          onClick={(e) => {
            e.stopPropagation();
            onLink(link);
          }}
        />
      ))}
      {children}
    </div>
  );
});
