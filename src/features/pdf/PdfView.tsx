import { type MouseEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Menu } from '../../ui/Menu';
import { platform } from '../../platform/platform';
import type { SyncRect } from '../../platform/types';
import { ask } from '../../state/ui';
import { IconButton } from '../../ui/controls';
import { findMatches, fitScale, GAP, type Match, pageAt, pageTops } from './layout';
import { type PdfLink, PdfPage } from './PdfPage';
import { type OutlineNode, usePdfDocument } from './usePdfDocument';
import { t } from '../../i18n';

type Zoom = 'width' | 'page' | number;
/** CSS pixels per PDF point at 100%. */
const ACTUAL = 96 / 72;
const STEPS = [0.25, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4].map((s) => s * ACTUAL);

function OutlineList({ nodes, go }: { nodes: OutlineNode[]; go: (dest: unknown) => void }) {
  return (
    <ul>
      {nodes.map((n, i) => (
        <li key={i}>
          <button type="button" onClick={() => go(n.dest)}>{n.title}</button>
          {n.items.length > 0 && <OutlineList nodes={n.items} go={go} />}
        </li>
      ))}
    </ul>
  );
}

export function PdfView({ data, highlight, highlightNonce = 0, onInverse, onProvenance, actions, overlay, reveal }: {
  data: Uint8Array<ArrayBuffer>;
  highlight?: SyncRect[];
  highlightNonce?: number;
  onInverse?: (page: number, x: number, y: number) => void;
  /** offered in the context menu of a page */
  onProvenance?: (page: number, x: number, y: number) => void;
  actions?: ReactNode;
  /** content over each page, for the Layout Edit mode */
  overlay?: (page: number, scale: number) => ReactNode;
  /** scrolls there when `nonce` changes */
  reveal?: { page: number; y: number; nonce: number } | null;
}) {
  const { pdf, error } = usePdfDocument(data);
  const scroller = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<Zoom>('width');
  const [scrollTop, setScrollTop] = useState(0);
  const [showOutline, setShowOutline] = useState(false);
  const [query, setQuery] = useState('');
  const [texts, setTexts] = useState<{ doc: unknown; pages: string[] } | null>(null);
  const [matchAt, setMatchAt] = useState(0);
  const [pageInput, setPageInput] = useState<string | null>(null);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setBox({ width: node.clientWidth, height: node.clientHeight }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scale = !pdf ? 1 : typeof zoom === 'number' ? zoom : fitScale(pdf.sizes, box, zoom);
  const layout = useMemo(() => pageTops(pdf?.sizes ?? [], scale), [pdf, scale]);
  const current = pageAt(layout.tops, scrollTop + box.height / 3) + 1;

  // Zooming keeps the same spot of the same page in view.
  const previous = useRef<{ tops: number[]; scale: number } | null>(null);
  useLayoutEffect(() => {
    const node = scroller.current;
    const before = previous.current;
    previous.current = { tops: layout.tops, scale };
    if (!node || !before || before.scale === scale || before.tops.length === 0) return;
    const page = pageAt(before.tops, node.scrollTop);
    node.scrollTop = layout.tops[page]! + (node.scrollTop - before.tops[page]!) * (scale / before.scale);
  }, [layout, scale]);

  const scrollTo = useCallback((page: number, y = 0) => {
    const top = layout.tops[page - 1];
    if (top !== undefined && scroller.current) scroller.current.scrollTop = top - GAP + y;
  }, [layout]);

  useEffect(() => {
    const first = highlight?.[0];
    if (first && pdf) scrollTo(first.page, Math.max(0, first.y * scale - box.height / 3));
    // Scroll only when a new forward search arrives or the document first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightNonce, pdf !== null]);

  useEffect(() => {
    if (reveal && pdf) scrollTo(reveal.page, Math.max(0, reveal.y * scale - box.height / 3));
    // Only a new request scrolls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.nonce]);

  const [visibleSync, setVisibleSync] = useState<SyncRect[]>([]);
  useEffect(() => {
    setVisibleSync(highlight ?? []);
    const timer = setTimeout(() => setVisibleSync([]), 3000);
    return () => clearTimeout(timer);
  }, [highlightNonce, highlight]);

  useEffect(() => {
    if (!pdf || !query || texts?.doc === pdf.doc) return;
    let cancelled = false;
    void Promise.all(pdf.sizes.map(async (_, i) => {
      const content = await (await pdf.doc.getPage(i + 1)).getTextContent();
      return content.items.map((item) => ('str' in item ? item.str : '')).join('');
    })).then((pages) => !cancelled && setTexts({ doc: pdf.doc, pages }));
    return () => {
      cancelled = true;
    };
  }, [pdf, query, texts]);

  const matches: Match[] = useMemo(
    () => (texts && texts.doc === pdf?.doc ? findMatches(texts.pages, query) : []), [texts, pdf, query],
  );
  const match = matches[matchAt % Math.max(1, matches.length)];
  const step = (by: number) => matches.length && setMatchAt((n) => (n + by + matches.length) % matches.length);

  useEffect(() => {
    if (match) scrollTo(match.page);
  }, [match?.page, match?.index]); // eslint-disable-line react-hooks/exhaustive-deps

  const goDest = useCallback(async (dest: unknown) => {
    if (!pdf) return;
    const explicit = (typeof dest === 'string' ? await pdf.doc.getDestination(dest) : dest) as unknown[] | null;
    if (!explicit?.[0]) return;
    const index = await pdf.doc.getPageIndex(explicit[0] as Parameters<typeof pdf.doc.getPageIndex>[0]);
    const mode = (explicit[1] as { name?: string } | undefined)?.name;
    const top = mode === 'XYZ' ? explicit[3] : mode === 'FitH' ? explicit[2] : null;
    const size = pdf.sizes[index]!;
    scrollTo(index + 1, typeof top === 'number' ? Math.max(0, (size.height - top) * scale) : 0);
  }, [pdf, scale, scrollTo]);

  const onLink = useCallback(async (link: PdfLink) => {
    if (!link.url) return void goDest(link.dest);
    const open = platform().openExternal;
    const answer = await ask({
      title: t('External link'),
      message: t('This document links to {url}', { url: link.url }),
      choices: [
        { id: 'cancel', label: t('Cancel') },
        { id: 'copy', label: t('Copy address'), tone: open ? undefined : 'primary' },
        ...(open ? [{ id: 'open', label: t('Open in browser'), tone: 'primary' as const }] : []),
      ],
    });
    if (answer?.choice === 'copy') await navigator.clipboard.writeText(link.url);
    if (answer?.choice === 'open') open?.(link.url);
  }, [goDest]);

  const [menu, setMenu] = useState<{ x: number; y: number; at: [number, number, number] } | null>(null);
  /** page number and PDF point under the pointer */
  const pointAt = (e: MouseEvent): [number, number, number] | null => {
    const page = (e.target as HTMLElement).closest<HTMLElement>('.pdf-page');
    if (!page) return null;
    const rect = page.getBoundingClientRect();
    return [Number(page.dataset.page), (e.clientX - rect.left) / scale, (e.clientY - rect.top) / scale];
  };
  const inverse = (e: MouseEvent) => {
    const at = pointAt(e);
    if (at) onInverse?.(...at);
  };

  const zoomBy = (direction: 1 | -1) => {
    const next = direction > 0 ? STEPS.find((s) => s > scale * 1.01) : [...STEPS].reverse().find((s) => s < scale * 0.99);
    if (next) setZoom(next);
  };

  const count = pdf?.sizes.length ?? 0;
  const first = Math.max(0, pageAt(layout.tops, scrollTop) - 1);
  const last = Math.min(count - 1, pageAt(layout.tops, scrollTop + box.height) + 1);

  return (
    <div className="pdf-view">
      <div className="pane-toolbar" role="toolbar" aria-label={t('PDF controls')}>
        <IconButton
          icon="outline" label={t('PDF outline')} pressed={showOutline} disabled={!pdf?.outline.length}
          onClick={() => setShowOutline((v) => !v)}
        />
        <IconButton icon="chevronUp" label={t('Previous page')} disabled={current <= 1} onClick={() => scrollTo(current - 1)} />
        <IconButton icon="chevronDown" label={t('Next page')} disabled={current >= count} onClick={() => scrollTo(current + 1)} />
        <form
          className="page-box"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(pageInput);
            if (n >= 1 && n <= count) scrollTo(Math.floor(n));
            setPageInput(null);
          }}
        >
          <input
            aria-label={t('Page number')} inputMode="numeric" value={pageInput ?? String(current)}
            onChange={(e) => setPageInput(e.target.value)} onBlur={() => setPageInput(null)}
          />
          <span>/ {count}</span>
        </form>
        <span className="toolbar-gap" />
        <IconButton icon="zoomOut" label={t('Zoom out')} onClick={() => zoomBy(-1)} />
        <span className="zoom-value">{Math.round((scale / ACTUAL) * 100)}%</span>
        <IconButton icon="zoomIn" label={t('Zoom in')} onClick={() => zoomBy(1)} />
        <IconButton icon="fitWidth" label={t('Fit width')} pressed={zoom === 'width'} onClick={() => setZoom('width')} />
        <IconButton icon="fitPage" label={t('Fit page')} pressed={zoom === 'page'} onClick={() => setZoom('page')} />
        <span className="toolbar-gap" />
        <div className="pdf-search">
          <input
            type="search" placeholder={t('Find in PDF')} aria-label={t('Find in PDF')} value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMatchAt(0);
            }}
            onKeyDown={(e) => e.key === 'Enter' && step(e.shiftKey ? -1 : 1)}
          />
          {query && (
            <span className="hint" role="status">
              {matches.length ? `${(matchAt % matches.length) + 1}/${matches.length}` : t('no matches')}
            </span>
          )}
        </div>
        <span className="toolbar-spacer" />
        {actions}
      </div>
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      <div className="pdf-body">
        {showOutline && pdf && (
          <nav className="pdf-outline" aria-label={t('PDF outline')}>
            <OutlineList nodes={pdf.outline} go={(d) => void goDest(d)} />
          </nav>
        )}
        <div
          className="pdf-scroll" ref={scroller} tabIndex={0} aria-label={t('PDF pages')} data-testid="pdf-scroll"
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          onDoubleClick={inverse}
          onContextMenu={(e) => {
            const at = onProvenance && pointAt(e);
            if (!at) return;
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, at });
          }}
          onClick={(e) => (e.ctrlKey || e.metaKey) && inverse(e)}
        >
          <div className="pdf-column" style={{ height: layout.total, minWidth: layout.width + 2 * GAP }}>
            {pdf && Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => {
              const number = first + i + 1;
              const size = pdf.sizes[number - 1]!;
              return (
                <PdfPage
                  key={number} doc={pdf.doc} number={number} scale={scale} top={layout.tops[number - 1]!}
                  width={Math.floor(size.width * scale)} height={Math.floor(size.height * scale)}
                  matches={matches.filter((m) => m.page === number).map((m) => m.index).join(',')}
                  queryLength={query.length} current={match?.page === number ? match.index : null}
                  highlight={visibleSync.filter((r) => r.page === number)} onLink={onLink}
                >
                  {overlay?.(number, scale)}
                </PdfPage>
              );
            })}
          </div>
        </div>
      </div>
      {menu && (
        <Menu
          x={menu.x} y={menu.y} label={t('PDF actions')} onClose={() => setMenu(null)}
          items={[{ label: t('Show provenance'), run: () => onProvenance?.(...menu.at) }]}
        />
      )}
    </div>
  );
}
