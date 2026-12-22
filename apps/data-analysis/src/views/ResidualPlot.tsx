/** Residual against fitted value: one series, a zero line and a tooltip; the table gives the same numbers. */
import { useState } from 'react';
import { t } from '../i18n';
import { show } from '../lib/values';
import type { Regression } from '../model';

const W = 560;
const H = 300;
const M = { left: 64, right: 14, top: 12, bottom: 40 };

/** Round tick values covering a range. */
export function ticks(min: number, max: number, count = 5): number[] {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export function ResidualPlot({ residuals, response }: { residuals: NonNullable<Regression['residuals']>; response: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const points = residuals.rows.flatMap((r) => {
    const x = Number(r.fitted);
    const y = Number(r.residual);
    return r.fitted !== null && r.residual !== null && Number.isFinite(x) && Number.isFinite(y) ? [{ x, y, row: r.row }] : [];
  });
  if (!points.length) return <p className="hint">{t('There are no residuals to draw.')}</p>;
  const xs = points.map((p) => p.x);
  const bound = Math.max(...points.map((p) => Math.abs(p.y))) * 1.1 || 1;
  const [minX, maxX] = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b))];
  const pad = (maxX - minX) * 0.04 || 1;
  const sx = (v: number) => M.left + ((v - (minX - pad)) / (maxX - minX + 2 * pad)) * (W - M.left - M.right);
  const sy = (v: number) => M.top + ((bound - v) / (2 * bound)) * (H - M.top - M.bottom);
  const at = hover === null ? null : points[hover];
  const nearest = (clientX: number, clientY: number, box: DOMRect) => {
    const x = ((clientX - box.left) / box.width) * W;
    const y = ((clientY - box.top) / box.height) * H;
    let best: number | null = null;
    let distance = 24 ** 2;
    points.forEach((p, i) => {
      const d = (sx(p.x) - x) ** 2 + (sy(p.y) - y) ** 2;
      if (d < distance) [best, distance] = [i, d];
    });
    setHover(best);
  };
  return (
    <figure className="plot">
      <figcaption>{t('Residuals of {name} against fitted values', { name: response })}</figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('Residual plot of {count} rows. The table below lists the values.', { count: points.length })}
        onPointerMove={(e) => nearest(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setHover(null)}
      >
        {ticks(-bound, bound).map((v) => (
          <g key={v}>
            <line className={v === 0 ? 'plot-zero' : 'plot-grid'} x1={M.left} x2={W - M.right} y1={sy(v)} y2={sy(v)} />
            <text x={M.left - 8} y={sy(v) + 4} textAnchor="end">{show(v)}</text>
          </g>
        ))}
        {ticks(minX, maxX).map((v) => <text key={v} x={sx(v)} y={H - M.bottom + 16} textAnchor="middle">{show(v)}</text>)}
        <text x={(M.left + W - M.right) / 2} y={H - 6} textAnchor="middle">{t('Fitted value')}</text>
        <text transform={`translate(12 ${(M.top + H - M.bottom) / 2}) rotate(-90)`} textAnchor="middle">{t('Residual')}</text>
        {points.map((p, i) => <circle key={p.row} className="plot-point" cx={sx(p.x)} cy={sy(p.y)} r={hover === i ? 6 : 4} />)}
      </svg>
      {at && (
        <div className="plot-tip" style={{ left: `${(sx(at.x) / W) * 100}%`, top: `${(sy(at.y) / H) * 100}%` }}>
          {t('Row')} {at.row}: {t('Fitted value')} {show(at.x)}, {t('Residual')} {show(at.y)}
        </div>
      )}
      {residuals.truncated && <p className="hint">{t('Only {shown} of {total} rows are drawn.', { shown: residuals.rows.length, total: residuals.total })}</p>}
      <details>
        <summary>{t('Table of residuals')}</summary>
        <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Table of residuals')}>
          <table className="table mono">
            <thead><tr><th>{t('Row')}</th><th>{t('Observed')}</th><th>{t('Fitted value')}</th><th>{t('Residual')}</th></tr></thead>
            <tbody>{residuals.rows.slice(0, 500).map((r) => <tr key={r.row}><th scope="row">{r.row}</th><td>{r.observed}</td><td>{r.fitted}</td><td>{r.residual}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
