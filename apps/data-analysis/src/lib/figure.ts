/** The figure configuration of the worker (plot.schema.json), as far as the designer edits it. */
export type SeriesType = 'scatter' | 'line' | 'errorbar' | 'bar' | 'histogram' | 'box' | 'heatmap' | 'contour' | 'fit' | 'residuals' | 'density';
export interface Style { color?: string; lineStyle?: string; lineWidth?: number; marker?: string; markerSize?: number; alpha?: number }
export interface Weights { kind?: 'sigma' | 'weight'; column?: string; constant?: string; fromUncertainty?: boolean; sigma?: 'absolute' | 'relative' }
export interface Annotation { x: number; y: number; text: string }
export interface Series {
  type: SeriesType; data: string; label?: string; style?: Style;
  colormap?: string; levelCount?: number; levels?: number[]; weights?: Weights;
  x?: string; y?: string; z?: string; xError?: string; yError?: string; column?: string; columns?: string[]; group?: string;
  /** `binsY` and `scale` belong to a density of points. */
  bins?: number; binsY?: number; scale?: 'linear' | 'log';
  model?: string; degree?: number; expression?: string; parameters?: { name: string; start?: number; min?: number; max?: number }[];
  band?: 'none' | 'confidence' | 'prediction'; level?: number; missing?: 'error' | 'exclude';
}
export interface Axis { label?: string; unit?: string; scale?: 'linear' | 'log'; min?: number; max?: number }
export interface Panel { x?: Axis; y?: Axis; title?: string; grid?: boolean; legend?: string; row?: number; column?: number; annotations?: Partial<Annotation>[]; series: Series[] }
export interface Figure {
  schemaVersion: '1.0'; size: { width: number; height: number }; dpi: number; font: { size: number; family?: string };
  layout: { rows: number; columns: number }; nonPositiveOnLog: 'error' | 'exclude'; panels: Panel[];
}
export interface Columns { all: string[]; numeric: string[] }

export const newFigure = (): Figure => ({
  schemaVersion: '1.0', size: { width: 86, height: 60 }, dpi: 300, font: { size: 9 }, layout: { rows: 1, columns: 1 },
  nonPositiveOnLog: 'error', panels: [{ series: [] }],
});

/** A series of this type on this data, with the first columns that fit. What it does not use is dropped. */
export function newSeries(type: SeriesType, data: string, columns: Columns, old?: Series): Series {
  const [first = '', second = first, third = second] = columns.numeric;
  const x = old?.x && columns.all.includes(old.x) ? old.x : first;
  const y = old?.y && columns.all.includes(old.y) ? old.y : second;
  const base: Series = { type, data, ...(old?.label && { label: old.label }), ...(old?.style && { style: old.style }) };
  switch (type) {
    // coloured by count: point and line styles do not apply
    case 'density': return { type, data, ...(old?.label && { label: old.label }), x, y };
    case 'histogram': return { ...base, column: x };
    case 'box': return { ...base, columns: columns.numeric.slice(0, 1) };
    case 'heatmap':
    case 'contour': return { ...base, x, y, z: third };
    case 'fit':
    case 'residuals': return { ...base, x, y, model: 'linear', ...(type === 'fit' && { band: 'confidence' as const, level: 0.95 }) };
    default: return { ...base, x, y };
  }
}

export function withLayout(figure: Figure, rows: number, columns: number): Figure {
  const panels = Array.from({ length: rows * columns }, (_, i) => figure.panels[i] ?? { series: [] });
  return { ...figure, layout: { rows, columns }, panels };
}

/** The panels, numbered from 1, that hold something and would not fit this layout. */
export const lostPanels = (figure: Figure, rows: number, columns: number): number[] =>
  figure.panels.flatMap((p, i) => (i >= rows * columns && (p.series.length || p.annotations?.length || p.title || p.x || p.y) ? [i + 1] : []));

/** What is sent to the worker: empty panels and empty texts left out, each panel at its place. */
export function toConfig(figure: Figure): Record<string, unknown> | null {
  const panels = figure.panels.flatMap((panel, i) => (panel.series.length === 0 ? [] : [{
    ...panel, row: Math.floor(i / figure.layout.columns), column: i % figure.layout.columns,
    // an annotation is drawn once it has its place and its text
    ...(panel.annotations && { annotations: panel.annotations.filter((a) => a.x !== undefined && a.y !== undefined && a.text) }),
  }]));
  if (!panels.length) return null;
  return JSON.parse(JSON.stringify({ ...figure, panels }, (_, v: unknown) => (v === '' ? undefined : v))) as Record<string, unknown>;
}

/** A published configuration as the designer's state. */
export function fromConfig(text: string): Figure {
  const config = JSON.parse(text) as Partial<Figure>;
  const base = newFigure();
  const layout = { ...base.layout, ...config.layout };
  const panels: Panel[] = Array.from({ length: layout.rows * layout.columns }, () => ({ series: [] }));
  for (const [i, panel] of (config.panels ?? []).entries()) {
    panels[panel.row === undefined && panel.column === undefined ? i : (panel.row ?? 0) * layout.columns + (panel.column ?? 0)] = panel;
  }
  return { ...base, ...config, layout, font: { ...base.font, ...config.font }, panels };
}

export const datasetsOf = (figure: Figure): Record<string, string> =>
  Object.fromEntries(figure.panels.flatMap((p) => p.series.map((s) => [s.data, s.data])));

export interface Count { count: number; rows?: [number, number][]; ranges?: [number, number][] }
export interface Density { bins: [number, number]; binSize: [number, number]; scale: 'linear' | 'log'; maxCount: number; outside: number }
export interface SeriesReport { panel: number; series: number; type: string; plotted: number; dropped: Record<string, Count>; outOfRange?: Count; density?: Density }

/**
 * The figure with one refused series turned into a density of its points, at the user's request.
 * The panel is counted as in what was sent, which has no empty panels.
 */
export function asDensity(figure: Figure, sentPanel: number, series: number): Figure {
  const at = figure.panels.flatMap((p, i) => (p.series.length ? [i] : []))[sentPanel];
  const density = (s: Series) => newSeries('density', s.data, { all: [s.x!, s.y!], numeric: [s.x!, s.y!] }, s);
  return { ...figure, panels: figure.panels.map((p, i) => (i !== at ? p : { ...p, series: p.series.map((s, j) => (j === series ? density(s) : s)) })) };
}

export const REASONS = ['missing', 'nonFinite', 'nonPositiveOnLog'] as const;

/** Left-out points of one series by reason; box plots report "column: reason", which is added up. */
export function droppedBy(report: SeriesReport, reason: (typeof REASONS)[number]): number {
  return Object.entries(report.dropped).reduce((n, [key, v]) => n + (key === reason || key.endsWith(`: ${reason}`) ? v.count : 0), 0);
}
