/** PlotConfig to PGFPlots, and back through the marker comment. */
import { escapeLatex } from '@litcius/latex-model';
import { codeHash, texProblem } from '../../lib/drawn';
import { columnValues, histogram, isNumeric, numberOf, numbers, type Table } from './data';
import { emptyConfig, PALETTE, type PlotConfig, type Series } from './types';
import { t } from '../../i18n';

const PREFIX = '% litcius-plot v1 ';

export const axisLabel = (label: string, unit: string): string => (unit ? `${label}${label ? ' ' : ''}(${unit})` : label);

const num = (v: number) => String(Number(v.toPrecision(10)));
const plainName = (name: string) => /^[A-Za-z0-9_\-+./() ]+$/.test(name) && !name.startsWith('column ');

const SEPARATORS = { ',': 'comma', ';': 'semicolon', '\t': 'tab' } as const;

/** `key=name` for pgfplots, or by position when the name would confuse it. */
function columnKey(table: Table, key: 'x' | 'y' | 'y error', column: string): string {
  const index = table.columns.indexOf(column);
  if (table.header && plainName(column)) return `${key}={${column}}`;
  return `${key} index=${index}`;
}

/** Whether TeX can read the x names straight from the file; others are written out, escaped. */
const linkedNames = (config: PlotConfig, table: Table, path: string | null): boolean =>
  path !== null && table.header && plainName(config.x) && columnValues(table, config.x).every((v) => !/[\\{}$%#&_^~]/.test(v));

export const categorical = (config: PlotConfig, table: Table): boolean => config.type !== 'histogram' && !isNumeric(table, config.x);

export function plotProblem(config: PlotConfig, table: Table | null): string | null {
  if (!config.source) return t('Choose a data file.');
  if (!table) return t('The data could not be read.');
  if (!table.rows.length) return t('The data file has no rows.');
  if (!config.series.length) return t('Add at least one series.');
  if (config.source.kind === 'file' && /[{}%#\\]/.test(config.source.path)) return t('The file name has characters LaTeX cannot read; rename the file.');
  for (const s of config.series) {
    if (!isNumeric(table, s.column)) return t('The column “{name}” is not numeric.', { name: s.column });
    if (s.error && !isNumeric(table, s.error)) return t('The error column “{name}” is not numeric.', { name: s.error });
    if (config.ylog && config.type !== 'histogram' && numbers(table, s.column).some((v) => v <= 0)) {
      return t('A logarithmic y axis needs positive values; “{name}” has others.', { name: s.column });
    }
  }
  if (config.xlog && (categorical(config, table) || config.type === 'bar')) return t('A logarithmic x axis needs a numeric line or scatter plot.');
  if (config.xlog && config.type !== 'histogram' && numbers(table, config.x).some((v) => v <= 0)) return t('A logarithmic x axis needs positive x values.');
  if (config.xlog && config.type === 'histogram') return t('Histograms use a linear x axis.');
  if (config.ylog && config.type === 'histogram') return t('Histograms use a linear y axis.');
  const texts: [string, string][] = [
    [t('The title'), config.title], [t('The x label'), axisLabel(config.xlabel, config.xunit)],
    [t('The y label'), axisLabel(config.ylabel, config.yunit)],
    ...config.series.map((s): [string, string] => [t('A legend entry'), s.label]),
    ...config.annotations.map((a): [string, string] => [t('An annotation'), a.text]),
  ];
  for (const [what, text] of texts) {
    const problem = texProblem(text);
    if (problem) return t('{what} {problem}.', { what, problem });
  }
  return null;
}

function seriesOptions(config: PlotConfig, s: Series): string {
  const color = PALETTE[s.color % PALETTE.length]!.name;
  if (config.type === 'bar') return `draw=${color}, fill=${color}`;
  if (config.type === 'histogram') return `const plot, draw=${color}, fill=${color}, fill opacity=0.55`;
  const mark = s.mark === 'none' ? (config.type === 'scatter' ? '*' : 'none') : s.mark;
  return [
    `color=${color}`, config.type === 'scatter' ? 'only marks' : `${s.line}, thick`,
    `mark=${mark}`, ...(mark !== 'none' && s.line !== 'solid' && config.type === 'line' ? ['mark options={solid}'] : []),
  ].join(', ');
}

function series(config: PlotConfig, table: Table, index: number, path: string | null): string[] {
  const s = config.series[index]!;
  const options = [seriesOptions(config, s), ...legendOptions(config, table, index)].join(', ');
  if (config.type === 'histogram') {
    const { edges, counts } = histogram(numbers(table, s.column), config.bins);
    const points = edges.map((e, i) => `(${num(e)},${counts[Math.min(i, counts.length - 1)]})`);
    return [`\\addplot[${options}] coordinates {`, `  ${points.join(' ')}`, '} \\closedcycle;'];
  }
  const keys = [
    `col sep=${SEPARATORS[table.delimiter]}`, ...(table.header ? [] : ['header=false']),
    categorical(config, table) ? 'x expr=\\coordindex' : columnKey(table, 'x', config.x),
    columnKey(table, 'y', s.column), ...(s.error ? [columnKey(table, 'y error', s.error)] : []),
  ];
  const errors = s.error ? ', error bars/.cd, y dir=both, y explicit' : '';
  const head = `\\addplot[${options}${errors}] table[${keys.join(', ')}]`;
  if (path !== null) return [`${head} {${path}};`];
  const names = categorical(config, table);
  const used = [...new Set([...(names ? [] : [config.x]), s.column, ...(s.error ? [s.error] : [])])];
  const inline = ['col sep=comma', names ? 'x expr=\\coordindex' : 'x index=0',
    `y index=${used.indexOf(s.column)}`, ...(s.error ? [`y error index=${used.indexOf(s.error)}`] : []), 'header=false'];
  return [
    `\\addplot[${options}${errors}] table[${inline.join(', ')}] {`,
    ...table.rows.map((r) => `  ${used.map((c) => r[table.columns.indexOf(c)]?.trim() || 'nan').join(',')}`),
    '};',
  ];
}

const barWidthPt = (config: PlotConfig, table: Table): number =>
  Math.max(1.5, Math.min(12, (config.width * 20) / (table.rows.length * config.series.length + 1)));

/** A series with no legend entry gets none; the next entry must still find its own plot. */
const unnamed = (s: Series): boolean => s.label.trim() === '';

function legendOptions(config: PlotConfig, table: Table, index: number): string[] {
  // `forget plot` also leaves a plot out of the automatic bar offsets, so every bar is then placed by hand (2pt apart, as pgfplots does)
  const placed = config.type === 'bar' && config.series.some(unnamed);
  return [
    ...(unnamed(config.series[index]!) ? ['forget plot'] : []),
    ...(placed ? [`bar shift=${num((index - (config.series.length - 1) / 2) * (barWidthPt(config, table) + 2))}pt`] : []),
  ];
}

function axisOptions(config: PlotConfig, table: Table, path: string | null): string[] {
  const out = [`width=${config.width}cm, height=${config.height}cm`];
  const xlabel = axisLabel(config.xlabel, config.xunit);
  const ylabel = axisLabel(config.ylabel, config.yunit);
  if (config.title) out.push(`title={${config.title}}`);
  if (xlabel) out.push(`xlabel={${xlabel}}`);
  if (ylabel) out.push(`ylabel={${ylabel}}`);
  if (config.xlog) out.push('xmode=log');
  if (config.ylog) out.push('ymode=log');
  if (config.grid) out.push('grid=major');
  if (config.legend !== 'none') out.push(`legend pos=${config.legend}`);
  const positive = () => config.series.every((s) => numbers(table, s.column).every((v) => !(v < 0)));
  if (config.type === 'bar') {
    out.push('ybar', `bar width=${num(barWidthPt(config, table))}pt`);
    if (!config.ylog && positive()) out.push('ymin=0');
    out.push('enlarge x limits=0.15', 'area legend');
  }
  if (config.type === 'histogram') out.push('ymin=0', 'area legend');
  if (categorical(config, table)) {
    out.push('xtick=data');
    if (linkedNames(config, table, path)) {
      out.push(`table/col sep=${SEPARATORS[table.delimiter]}`, `xticklabels from table={${path}}{${config.x}}`);
    } else {
      out.push(`xticklabels={${columnValues(table, config.x).map((v) => `{${escapeLatex(v)}}`).join(',')}}`);
    }
  }
  return out;
}

export interface Generated { code: string; packages: string[] }

/** `path` is what `\addplot table` names, or null to write the values into the source. */
export function generate(config: PlotConfig, table: Table, path: string | null): Generated {
  const colors = [...new Set(config.series.map((s) => s.color % PALETTE.length))]
    .map((i) => `\\definecolor{${PALETTE[i]!.name}}{HTML}{${PALETTE[i]!.hex.slice(1).toUpperCase()}}`);
  const body = [
    '\\begin{tikzpicture}',
    ...colors.map((c) => `  ${c}`),
    '  \\begin{axis}[',
    ...axisOptions(config, table, path).map((o) => `    ${o},`),
    '  ]',
    ...config.series.flatMap((s, i) => [
      ...series(config, table, i, path),
      ...(config.legend === 'none' || unnamed(s) ? [] : [`\\addlegendentry{${s.label}}`]),
    ]).map((l) => `    ${l}`),
    ...config.annotations.map((a) => `    \\node[anchor=south west, font=\\small] at (axis cs:${num(a.x)},${num(a.y)}) {${a.text}};`),
    '  \\end{axis}',
    '\\end{tikzpicture}',
  ].join('\n');
  const code = `${PREFIX}${codeHash(body)} ${JSON.stringify(config)}\n${body}`;
  const fromTable = categorical(config, table) && linkedNames(config, table, path);
  return { code, packages: ['pgfplots', ...(fromTable ? ['pgfplotstable'] : []), 'pgfplotscompat'] };
}

export interface Recognized { config: PlotConfig; edited: boolean }

/** Reads back the configuration; `edited` when the code below no longer is what was generated. */
export function recognize(code: string): Recognized | { reason: string } {
  const [first = '', ...rest] = code.split('\n');
  const marker = /^% litcius-plot v1 ([0-9a-f]{8}) (\{.*\})\s*$/.exec(first);
  if (!marker) return { reason: t('it was not made with the plot builder') };
  try {
    const stored = JSON.parse(marker[2]!) as Partial<PlotConfig>;
    if (!Array.isArray(stored.series) || !Array.isArray(stored.annotations)) return { reason: t('its stored settings are incomplete') };
    const config = { ...emptyConfig(), ...stored };
    // the settings are text from a file: keep numbers numbers
    config.width = numberOf(String(config.width)) || 10;
    config.height = numberOf(String(config.height)) || 7;
    return { config, edited: codeHash(rest.join('\n')) !== marker[1] };
  } catch {
    return { reason: t('its stored settings are damaged') };
  }
}
