/** Outlines over the figures of one page, and handles to resize the selected one. */
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import type { SyncRect } from '../../platform/types';
import { useBuild } from '../../state/build';
import { useDocuments } from '../../state/documents';
import { selectElement, useLayout } from '../../state/layout';
import { useUi } from '../../state/ui';
import { revealSource } from '../../state/editor';
import { t } from '../../i18n';
import { moveFigure, resizeFigure } from './apply';
import type { FigureElement } from './model';
import { elementName, isStale } from './names';

export function PageOverlay({ page, scale }: { page: number; scale: number }) {
  const elements = useLayout((s) => s.elements);
  const selected = useLayout((s) => s.selected);
  const stale = useStaleFiles();
  const moves = useLayout((s) => s.moves);
  const drag = useLayout((s) => s.drag);
  const move = useDrag(elements.find((e) => e.id === selected && !e.reason && !stale.includes(e.file)));
  const style = (b: { x: number; y: number; width: number; height: number }) =>
    ({ left: b.x * scale, top: b.y * scale, width: b.width * scale, height: b.height * scale });
  const lines = drag && moves?.targets.filter((target) => target.line.page === page).map((target) => (
    <span
      key={`drop:${target.gap}`} data-drop={target.gap}
      className={`layout-drop ${target.refusal ? 'is-refused' : ''} ${drag.gap === target.gap ? 'is-over' : ''}`}
      style={{ left: target.line.x * scale, top: target.line.y * scale, width: target.line.width * scale }}
    >
      {drag.gap === target.gap && <span role="status">{target.refusal ? `${target.name}: ${t(target.refusal)}` : target.name}</span>}
    </span>
  ));
  const boxes = elements.flatMap((element) => element.boxes.filter((b) => b.page === page).map((box, i) => {
    const active = element.id === selected;
    const state = element.reason ? 'is-unsupported' : stale.includes(element.file) ? 'is-stale' : '';
    return (
      <span key={`${element.id}:${i}`}>
        <button
          type="button" className={`layout-box ${state}`} aria-pressed={active} data-element={element.id}
          aria-label={t('{name}, {file} line {line}', { name: elementName(element), file: element.file, line: element.line })}
          style={style(box)}
          {...(active && move.handlers)}
          onClick={(e) => {
            e.stopPropagation();
            if (move.dragged()) return;
            // a click on a picture of the selected figure picks that part
            const sheet = e.currentTarget.getBoundingClientRect();
            const x = box.x + (e.clientX - sheet.left) / scale;
            const y = box.y + (e.clientY - sheet.top) / scale;
            const picture = element.graphics.findIndex((g) => g.boxes.some((b) => b.page === page
              && x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height));
            useLayout.setState({ picture: active && picture >= 0 ? picture : null });
            selectElement(element.id);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            void revealSource(element.file, element.line, 1);
          }}
          onKeyDown={(e) => e.key === 'Escape' && !useLayout.getState().drag && selectElement(null)}
        />
        {active && drag && <span className="layout-preview" style={{ ...style(box), translate: `${drag.dx}px ${drag.dy}px` }} />}
        {active && [...element.graphics.flatMap((g) => g.boxes), ...element.captions]
          .filter((b) => b.page === page)
          .map((b, j) => <span key={j} className="layout-part" style={style(b)} />)}
        {active && !state && element.graphics.map((g, index) => g.widths && g.boxes[0]?.page === page && (
          <Handle key={index} element={element} index={index} box={g.boxes[0]} column={box} scale={scale} />
        ))}
      </span>
    );
  }));
  return <>{boxes}{lines}</>;
}

/** The place whose drawn line is nearest to the pointer. */
function nearest(x: number, y: number): number | null {
  let best: { gap: number; distance: number } | null = null;
  for (const line of document.querySelectorAll<HTMLElement>('[data-drop]')) {
    const r = line.getBoundingClientRect();
    const distance = Math.abs(r.top - y) + Math.max(0, r.left - x, x - r.right);
    if (!best || distance < best.distance) best = { gap: Number(line.dataset.drop), distance };
  }
  return best && best.gap;
}

/** Dragging the selected figure to another place: a preview, one move on release, none on Escape. */
function useDrag(element: FigureElement | undefined) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const applying = useLayout((s) => s.busy);
  const busy = useBuild((s) => s.running) || applying;
  const dragging = useLayout((s) => !!s.drag);
  const cancel = () => {
    start.current = null;
    useLayout.setState({ drag: null });
  };
  useEffect(() => {
    if (!dragging) return;
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && cancel();
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [dragging]);
  const handlers = element && !busy ? {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      moved.current = false;
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current = { x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (!start.current) return;
      const [dx, dy] = [e.clientX - start.current.x, e.clientY - start.current.y];
      if (!moved.current && Math.hypot(dx, dy) < 5) return;
      moved.current = true;
      useLayout.setState({ drag: { dx, dy, gap: nearest(e.clientX, e.clientY) } });
    },
    onPointerUp: () => {
      const { drag, moves } = useLayout.getState();
      const target = start.current && moves?.targets.find((x) => x.gap === drag?.gap);
      cancel();
      if (!target) return;
      if (target.refusal) useUi.getState().notify(t(target.refusal), 'error');
      else void moveFigure(element, target.gap);
    },
    onPointerCancel: cancel,
  } : undefined;
  return { handlers, dragged: () => moved.current };
}

/** Files that no longer hold the compiled text. */
export function useStaleFiles(): string[] {
  const revs = useLayout((s) => s.revs);
  const joined = useStale(revs);
  return joined ? joined.split('\n') : [];
}

const useStale = (revs: Record<string, string>) =>
  useDocuments((s) => s.docs.filter((d) => isStale(d, revs)).map((d) => d.path).join('\n'));

const MIN_POINTS = 8;
const SHARES = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1];

/**
 * The corner handle of one picture: a preview while dragging or stepping with the arrow keys, one
 * edit on release or Enter, nothing on Escape.
 */
function Handle({ element, index, box, column, scale }: {
  element: FigureElement; index: number; box: SyncRect; column: SyncRect; scale: number;
}) {
  const [preview, setPreview] = useState<{ x: number; y: number } | null>(null);
  const applying = useLayout((s) => s.busy);
  const busy = useBuild((s) => s.running) || applying;
  const keepRatio = useLayout((s) => s.keepRatio);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const widths = element.graphics[index]!.widths!;
  const cancel = () => {
    drag.current = null;
    setPreview(null);
  };
  useEffect(() => {
    if (!preview) return;
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && cancel();
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [preview]);

  /** a width within a few points of a simple share of the line becomes that share */
  const snapped = (f: number) => {
    const share = SHARES.find((k) => Math.abs(box.width * f - k * widths.line) < 3);
    return share ? (share * widths.line) / box.width : f;
  };
  /** factors limited to the width of the line, with the ratio kept unless `free` */
  const limited = (x: number, y: number, free: boolean) => {
    const clamp = (f: number) => Math.min(Math.max(widths.line, box.width) / box.width, Math.max(MIN_POINTS / box.width, f));
    if (free) return { x: clamp(x), y: Math.max(MIN_POINTS / box.height, y) };
    const f = snapped(clamp(Math.abs(x - 1) >= Math.abs(y - 1) ? x : y));
    return { x: f, y: f };
  };
  const commit = (size: { x: number; y: number } | null) => {
    cancel();
    if (size && (Math.abs(size.x - 1) > 0.005 || Math.abs(size.y - 1) > 0.005)) void resizeFigure(element, index, size.x, size.y);
  };
  const shown = preview ?? { x: 1, y: 1 };
  const path = element.graphics[index]!.path;
  return (
    <>
      {/* the edges and middle of the line the figure stands in */}
      {preview && [0, 0.5, 1].map((k) => (
        <span key={k} className="layout-guide" style={{ left: (column.x + column.width * k) * scale, top: column.y * scale, height: column.height * scale }} />
      ))}
      {preview && (
        <span className="layout-preview" style={{ left: box.x * scale, top: box.y * scale, width: box.width * preview.x * scale, height: box.height * preview.y * scale }}>
          <span role="status">
            {t('{points} pt wide ({percent}% of the line)', {
              points: (box.width * preview.x).toFixed(0), percent: ((box.width * preview.x * 100) / widths.line).toFixed(0),
            })}
          </span>
        </span>
      )}
      <button
        type="button" className="layout-handle" disabled={busy}
        aria-label={t('Resize {path}: arrow keys change the size, Enter applies, Escape cancels', { path })}
        style={{ left: (box.x + box.width * shown.x) * scale, top: (box.y + box.height * shown.y) * scale }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY };
          setPreview({ x: 1, y: 1 });
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const x = 1 + (e.clientX - drag.current.x) / (box.width * scale);
          const y = 1 + (e.clientY - drag.current.y) / (box.height * scale);
          setPreview(limited(x, y, !keepRatio || e.shiftKey));
        }}
        onPointerUp={() => drag.current && commit(preview)}
        onPointerCancel={cancel}
        onBlur={cancel}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.01 : 0.05;
          const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
          const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
          if (e.key === 'Enter') commit(preview);
          else if (dx || dy) setPreview(limited(shown.x + (dx || (keepRatio ? dy : 0)), shown.y + (dy || (keepRatio ? dx : 0)), !keepRatio));
          else return;
          e.preventDefault();
        }}
      />
    </>
  );
}
