/** An SVG drawing close to what PGFPlots will print. It is always black on white, like paper. */
import { forwardRef } from 'react';
import { TexText } from '../../lib/svgText';
import { columnValues, histogram, numbers, type Table } from './data';
import { axisLabel, categorical } from './pgf';
import { scale, tickLabel } from './scale';
import { type MarkStyle, PALETTE, type PlotConfig } from './types';
import { t, tMessage } from '../../i18n';

const PX = 40; // per cm
const INK = '#1a1a1a';
const DASH = { solid: undefined, dashed: '6 4', dotted: '2 3', 'densely dashdotted': '7 3 2 3' } as const;

function Mark({ shape, x, y, color }: { shape: MarkStyle; x: number; y: number; color: string }) {
  if (shape === '*') return <circle cx={x} cy={y} r={3.5} fill={color} />;
  if (shape === 'square*') return <rect x={x - 3.2} y={y - 3.2} width={6.4} height={6.4} fill={color} />;
  if (shape === 'triangle*') return <path d={`M${x} ${y - 4.5}L${x + 4} ${y + 3}H${x - 4}Z`} fill={color} />;
  if (shape === 'diamond*') return <path d={`M${x} ${y - 4.5}L${x + 3.5} ${y}L${x} ${y + 4.5}L${x - 3.5} ${y}Z`} fill={color} />;
  if (shape === 'x') return <path d={`M${x - 3} ${y - 3}l6 6m0 -6l-6 6`} stroke={color} strokeWidth={1.5} />;
  return null;
}

export const PlotPreview = forwardRef<SVGSVGElement, { config: PlotConfig; table: Table }>(({ config, table }, ref) => {
  // PGFPlots' width and height include the labels
  const width = config.width * PX;
  const height = config.height * PX;
  const box = { left: 58, top: config.title ? 30 : 12, right: config.legend === 'outer north east' ? 120 : 14, bottom: 44 };
  const w = Math.max(40, width - box.left - box.right);
  const h = Math.max(40, height - box.top - box.bottom);
  const bars = config.type === 'bar';
  const hist = config.type === 'histogram';
  const names = categorical(config, table) ? columnValues(table, config.x) : null;
  const xs = names ? names.map((_, i) => i) : numbers(table, config.x);
  const binned = hist ? config.series.map((s) => histogram(numbers(table, s.column), config.bins)) : [];
  const ys = hist
    ? binned.flatMap((b) => [0, ...b.counts])
    : config.series.flatMap((s) => {
      const values = numbers(table, s.column);
      const errors = s.error ? numbers(table, s.error) : [];
      return values.flatMap((v, i) => [v - (errors[i] || 0), v + (errors[i] || 0)]);
    });
  const x = scale(hist ? binned.flatMap((b) => b.edges) : xs, { log: config.xlog, enlarge: bars ? 0.15 : 0.1 });
  const y = scale(ys, { log: config.ylog, enlarge: 0.1, ...((hist || (bars && ys.every((v) => !(v < 0)))) && { min: 0 }) });
  const px = (v: number) => box.left + x.at(v) * w;
  const py = (v: number) => box.top + (1 - y.at(v)) * h;
  const xTicks = names ? names.map((_, i) => i) : x.ticks;
  const skip = Math.ceil(xTicks.length / 12);
  const barWidth = Math.max(2, Math.min(16, (config.width * 20) / (table.rows.length * config.series.length + 1)) * 1.4);
  const entries = config.series.filter((s) => s.label.trim() !== '');
  const legendWidth = 34 + Math.max(0, ...entries.map((s) => s.label.length)) * 7;
  const legendHeight = entries.length * 17 + 8;
  const corner = {
    'north west': [box.left + 8, box.top + 8], 'north east': [box.left + w - legendWidth - 8, box.top + 8],
    'south west': [box.left + 8, box.top + h - legendHeight - 8],
    'south east': [box.left + w - legendWidth - 8, box.top + h - legendHeight - 8],
    'outer north east': [box.left + w + 8, box.top], none: [0, 0],
  }[config.legend];
  const total = config.legend === 'outer north east' ? Math.max(width, box.left + w + 16 + legendWidth) : width;

  return (
    <svg
      ref={ref} className="plot-preview" viewBox={`0 0 ${total} ${height}`} width={total} height={height}
      xmlns="http://www.w3.org/2000/svg" role="img" aria-label={t('Preview: {type} plot of {series}', { type: tMessage(config.type), series: config.series.map((s) => s.label.trim() || s.column).join(', ') })}
      fontFamily="'Latin Modern Roman', 'Computer Modern', Georgia, serif" fontSize="12" fill={INK}
    >
      <rect width={total} height={height} fill="#ffffff" />
      {config.title && <TexText value={config.title} x={box.left + w / 2} y={18} textAnchor="middle" />}
      {xTicks.map((t, i) => (
        <g key={`x${t}`}>
          {config.grid && <line x1={px(t)} x2={px(t)} y1={box.top} y2={box.top + h} stroke="#d4d4d4" />}
          <line x1={px(t)} x2={px(t)} y1={box.top + h} y2={box.top + h - 4} stroke={INK} />
          {i % skip === 0 && <text x={px(t)} y={box.top + h + 15} textAnchor="middle">{names ? names[i] : tickLabel(t)}</text>}
        </g>
      ))}
      {y.ticks.map((t) => (
        <g key={`y${t}`}>
          {config.grid && <line x1={box.left} x2={box.left + w} y1={py(t)} y2={py(t)} stroke="#d4d4d4" />}
          <line x1={box.left} x2={box.left + 4} y1={py(t)} y2={py(t)} stroke={INK} />
          <text x={box.left - 6} y={py(t) + 4} textAnchor="end">{tickLabel(t)}</text>
        </g>
      ))}
      {config.series.map((s, n) => {
        const color = PALETTE[s.color % PALETTE.length]!.hex;
        const values = numbers(table, s.column);
        const errors = s.error ? numbers(table, s.error) : null;
        if (hist) {
          const b = binned[n]!;
          return b.counts.map((c, i) => (
            <rect key={`${n}-${i}`} x={px(b.edges[i]!)} y={py(c)} width={px(b.edges[i + 1]!) - px(b.edges[i]!)} height={py(0) - py(c)} fill={color} fillOpacity={0.55} stroke={color} />
          ));
        }
        const offset = bars ? (n - (config.series.length - 1) / 2) * (barWidth + 2) : 0;
        const points = values.map((v, i) => ({ x: px(xs[i]!) + offset, y: py(v), v, e: errors?.[i] ?? 0 }))
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
        const mark: MarkStyle = s.mark === 'none' && config.type === 'scatter' ? '*' : s.mark;
        return (
          <g key={n} data-series={s.column}>
            {bars && points.map((p, i) => {
              const base = py(config.ylog ? y.min : Math.max(0, y.min));
              return <rect key={i} x={p.x - barWidth / 2} y={Math.min(p.y, base)} width={barWidth} height={Math.abs(base - p.y)} fill={color} />;
            })}
            {config.type === 'line' && <polyline points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={color} strokeWidth={2} strokeDasharray={DASH[s.line]} />}
            {errors && points.map((p, i) => (
              <path key={i} d={`M${p.x} ${py(p.v - p.e)}V${py(p.v + p.e)}M${p.x - 3} ${py(p.v - p.e)}h6M${p.x - 3} ${py(p.v + p.e)}h6`} stroke={bars ? INK : color} fill="none" />
            ))}
            {!bars && points.map((p, i) => <Mark key={i} shape={mark} x={p.x} y={p.y} color={color} />)}
          </g>
        );
      })}
      <rect x={box.left} y={box.top} width={w} height={h} fill="none" stroke={INK} />
      {config.annotations.map((a, i) => <TexText key={i} value={a.text} x={px(a.x) + 3} y={py(a.y) - 4} />)}
      <TexText value={axisLabel(config.xlabel, config.xunit)} x={box.left + w / 2} y={height - 8} textAnchor="middle" />
      <TexText value={axisLabel(config.ylabel, config.yunit)} transform={`translate(14 ${box.top + h / 2}) rotate(-90)`} textAnchor="middle" />
      {config.legend !== 'none' && entries.length > 0 && (
        <g transform={`translate(${corner![0]} ${corner![1]})`}>
          <rect width={legendWidth} height={legendHeight} fill="#ffffff" stroke={INK} />
          {entries.map((s, i) => {
            const color = PALETTE[s.color % PALETTE.length]!.hex;
            const at = 13 + i * 17;
            return (
              <g key={i}>
                {bars || hist
                  ? <rect x={8} y={at - 5} width={14} height={10} fill={color} />
                  : (
                    <>
                      {config.type === 'line' && <line x1={5} x2={25} y1={at} y2={at} stroke={color} strokeWidth={2} strokeDasharray={DASH[s.line]} />}
                      <Mark shape={s.mark === 'none' && config.type === 'scatter' ? '*' : s.mark} x={15} y={at} color={color} />
                    </>
                  )}
                <TexText value={s.label} x={30} y={at + 4} />
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
});
PlotPreview.displayName = 'PlotPreview';
