/** A table of any length: rows and columns are drawn only where visible, pages come from the backend. */
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { Column, Page, Row } from '../model';
import { explain } from '../lib/messages';
import { call } from '../state/app';

const ROW = 24;
const COL = 150;
const INDEX = 70;
const PAGE = 200;

export interface GridTarget { row: number; seq: number }

export function DataGrid({ artifactId, columns, total, revision, label, target }: {
  artifactId: string; columns: Column[]; total: number; revision: number; label: string;
  /** Source row number to bring into view. */
  target?: GridTarget | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, height: 400, width: 900 });
  const [active, setActive] = useState({ r: 0, c: 0 });
  const [error, setError] = useState<string | null>(null);
  const [, setLoaded] = useState(0);
  const key = `${artifactId}\n${revision}`;
  const cache = useRef({ key: '', pages: new Map<number, Row[] | null>() });
  if (cache.current.key !== key) cache.current = { key, pages: new Map() };

  const measure = useCallback(() => {
    const node = ref.current;
    if (node) setView({ top: node.scrollTop, left: node.scrollLeft, height: node.clientHeight || 400, width: node.clientWidth || 900 });
  }, []);
  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [measure]);

  const first = Math.max(0, Math.floor(view.top / ROW) - 5);
  const last = Math.min(total, Math.ceil((view.top + view.height) / ROW) + 5);
  const firstColumn = Math.max(0, Math.floor(view.left / COL) - 1);
  const lastColumn = Math.min(columns.length, Math.ceil((view.left + view.width) / COL) + 1);

  useEffect(() => {
    const holder = cache.current;
    const wanted = [Math.floor(first / PAGE), Math.floor(Math.max(first, last - 1) / PAGE)];
    for (const index of new Set(wanted)) {
      if (holder.pages.has(index)) continue;
      holder.pages.set(index, null);
      const load = async () => {
        // A page may hold fewer rows than asked (very wide tables).
        const rows: Row[] = [];
        while (rows.length < PAGE && index * PAGE + rows.length < total) {
          const page: Page = await call('analysisPage', { artifactId, offset: index * PAGE + rows.length, limit: PAGE - rows.length });
          if (!page.rows.length) break;
          rows.push(...page.rows);
        }
        holder.pages.set(index, rows);
        setLoaded((n) => n + 1);
        setError(null);
      };
      load().catch((e: unknown) => {
        holder.pages.delete(index);
        setError(explain(e));
      });
    }
  }, [artifactId, first, last, total, key]);

  const reveal = useCallback((r: number, c: number) => {
    const node = ref.current;
    if (!node) return;
    const top = r * ROW;
    if (top < node.scrollTop) node.scrollTop = top;
    else if (top + 2 * ROW > node.scrollTop + node.clientHeight) node.scrollTop = top + 2 * ROW - node.clientHeight;
    const left = c * COL;
    if (left < node.scrollLeft) node.scrollLeft = left;
    else if (left + COL + INDEX > node.scrollLeft + node.clientWidth) node.scrollLeft = left + COL + INDEX - node.clientWidth;
    measure();
  }, [measure]);

  useEffect(() => {
    if (!target) return;
    const r = Math.min(Math.max(target.row - 1, 0), total - 1);
    setActive((a) => ({ ...a, r }));
    reveal(r, 0);
    ref.current?.focus();
  }, [target, total, reveal]);

  const onKeyDown = (e: KeyboardEvent) => {
    const screen = Math.max(1, Math.floor(view.height / ROW) - 2);
    let { r, c } = active;
    if (e.key === 'ArrowDown') r += 1;
    else if (e.key === 'ArrowUp') r -= 1;
    else if (e.key === 'ArrowRight') c += 1;
    else if (e.key === 'ArrowLeft') c -= 1;
    else if (e.key === 'PageDown') r += screen;
    else if (e.key === 'PageUp') r -= screen;
    else if (e.key === 'Home') { c = 0; if (e.ctrlKey || e.metaKey) r = 0; }
    else if (e.key === 'End') { c = columns.length - 1; if (e.ctrlKey || e.metaKey) r = total - 1; }
    else return;
    e.preventDefault();
    r = Math.min(Math.max(r, 0), total - 1);
    c = Math.min(Math.max(c, 0), columns.length - 1);
    setActive({ r, c });
    reveal(r, c);
  };

  const rowAt = (i: number) => cache.current.pages.get(Math.floor(i / PAGE))?.[i % PAGE];
  const shown = Array.from({ length: Math.max(0, lastColumn - firstColumn) }, (_, i) => firstColumn + i);
  const cellId = `${artifactId}-cell`;

  return (
    <div className="grid-wrap">
      {error && <p className="field-error" role="alert">{error}</p>}
      <div
        ref={ref} className="grid" role="grid" tabIndex={0} aria-label={label} aria-rowcount={total + 1} aria-colcount={columns.length + 1}
        aria-activedescendant={total ? `${cellId}-${active.r}-${active.c}` : undefined} aria-readonly="true"
        onScroll={measure} onKeyDown={onKeyDown}
      >
        <div role="presentation" style={{ width: INDEX + columns.length * COL, height: ROW * (total + 1), position: 'relative' }}>
          <div role="row" className="grid-head" aria-rowindex={1}>
            <div role="columnheader" className="grid-index" style={{ width: INDEX }} aria-colindex={1}>{t('Row')}</div>
            {shown.map((c) => {
              const column = columns[c]!;
              return (
                <div key={c} role="columnheader" aria-colindex={c + 2} className="grid-th" style={{ left: INDEX + c * COL, width: COL }} title={column.description}>
                  <span className="ellipsis">{column.name}</span>
                  <span className="grid-unit">{column.unit ? `[${column.unit}]` : column.type}</span>
                </div>
              );
            })}
          </div>
          {Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i).map((r) => {
            const row = rowAt(r);
            return (
              <div key={r} role="row" className="grid-row" aria-rowindex={r + 2} style={{ top: ROW * (r + 1) }}>
                <div role="rowheader" className="grid-index" style={{ width: INDEX }} aria-colindex={1}>{row ? row.row : '…'}</div>
                {shown.map((c) => {
                  const value = row?.cells[c];
                  const numeric = columns[c]!.type === 'number' || columns[c]!.type === 'integer';
                  return (
                    <div
                      key={c} id={`${cellId}-${r}-${c}`} role="gridcell" aria-colindex={c + 2} aria-selected={active.r === r && active.c === c}
                      className={`grid-cell${numeric ? ' is-number' : ''}`} style={{ left: INDEX + c * COL, width: COL }}
                      title={value ?? undefined} onMouseDown={() => setActive({ r, c })}
                    >
                      {!row ? '' : value === null ? <span className="grid-missing">{t('missing')}</span>
                        : value === '' ? <span className="grid-empty">{t('empty text')}</span> : value}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <p className="hint grid-status">{t('{rows} rows, {columns} columns. Values are shown with the digits of the source.', { rows: total, columns: columns.length })}</p>
    </div>
  );
}
