import { escapeLatex } from '@litcius/latex-model';

export type PlotType = 'line' | 'scatter' | 'bar' | 'histogram';
export type LineStyle = 'solid' | 'dashed' | 'dotted' | 'densely dashdotted';
export type MarkStyle = 'none' | '*' | 'square*' | 'triangle*' | 'diamond*' | 'x';

export interface Series {
  column: string;
  error: string | null;
  label: string;
  color: number;
  line: LineStyle;
  mark: MarkStyle;
}

export type DataSource =
  | { kind: 'file'; path: string }
  | { kind: 'inline'; columns: string[]; rows: string[][] };

export interface Annotation { x: number; y: number; text: string }

export interface PlotConfig {
  type: PlotType;
  source: DataSource | null;
  x: string;
  series: Series[];
  bins: number;
  title: string;
  xlabel: string;
  xunit: string;
  ylabel: string;
  yunit: string;
  xlog: boolean;
  ylog: boolean;
  grid: boolean;
  legend: 'north west' | 'north east' | 'south west' | 'south east' | 'outer north east' | 'none';
  annotations: Annotation[];
  width: number;
  height: number;
}

/** Print-safe, checked for colour-vision deficiency in this order. */
export const PALETTE = [
  { name: 'litblue', hex: '#257de0', label: 'Blue' },
  { name: 'litorange', hex: '#f47230', label: 'Orange' },
  { name: 'litaqua', hex: '#00b894', label: 'Aqua' },
  { name: 'lityellow', hex: '#f2a600', label: 'Yellow' },
  { name: 'litpink', hex: '#ee7fac', label: 'Pink' },
  { name: 'litgreen', hex: '#008a17', label: 'Green' },
] as const;

const STYLES: readonly [LineStyle, MarkStyle][] = [
  ['solid', '*'], ['dashed', 'square*'], ['dotted', 'triangle*'],
  ['densely dashdotted', 'diamond*'], ['solid', 'x'], ['dashed', 'none'],
];

export const newSeries = (column: string, index: number): Series => ({
  column, error: null, label: escapeLatex(column), color: index % PALETTE.length,
  line: STYLES[index % STYLES.length]![0], mark: STYLES[index % STYLES.length]![1],
});

export const emptyConfig = (): PlotConfig => ({
  type: 'line', source: null, x: '', series: [], bins: 10, title: '', xlabel: '', xunit: '', ylabel: '', yunit: '',
  xlog: false, ylog: false, grid: true, legend: 'north west', annotations: [], width: 10, height: 7,
});
