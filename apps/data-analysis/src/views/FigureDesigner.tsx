/**
 * Designs a figure and publishes it. The preview is drawn by the worker that writes the published
 * files, so what is shown is what gets published.
 */
import { useEffect, useMemo, useState } from 'react';
import { Button, IconButton } from '../../../../src/ui/controls';
import { confirmAction } from '../../../../src/state/ui';
import { msg, t } from '../i18n';
import {
  datasetsOf, droppedBy, fromConfig, asDensity, lostPanels, newFigure, newSeries, REASONS, toConfig, withLayout,
  type Annotation, type Axis, type Columns, type Figure, type Panel, type Series, type SeriesReport, type SeriesType, type Style, type Weights,
} from '../lib/figure';
import { explain, warningText } from '../lib/messages';
import { idFrom, show, validId } from '../lib/values';
import type { Artifact } from '../model';
import { toBackendError } from '../platform/backend';
import { call, cancel, refresh, report, select, tracked, useApp } from '../state/app';
import { ArtifactHead } from './DatasetView';
import { isDataset } from './Explorer';
import { formatParameters, parseParameters } from './Inference';
import { Checks, Notice, Select, Text } from './shared';
import { useColumns } from './useColumns';

const TYPES: [SeriesType, string][] = [
  ['scatter', msg('Points')], ['line', msg('Line')], ['errorbar', msg('Points with error bars')], ['fit', msg('Fitted curve')],
  ['residuals', msg('Residuals of a fit')], ['bar', msg('Bars')], ['histogram', msg('Histogram')], ['box', msg('Box plot')],
  ['heatmap', msg('Heat map')], ['contour', msg('Contours')], ['density', msg('Density of points')],
];
/** The worker's own palette (Okabe and Ito), safe for colour vision deficiencies. */
const COLORS: [string, string][] = [
  ['', msg('Automatic')], ['#0072b2', msg('Blue')], ['#d55e00', msg('Vermillion')], ['#009e73', msg('Green')],
  ['#cc79a7', msg('Purple')], ['#e69f00', msg('Orange')], ['#56b4e9', msg('Sky blue')], ['#000000', msg('Black')],
];
const LAYOUTS = ['1×1', '1×2', '2×1', '2×2', '1×3', '3×1'];
const FORMATS = ['svg', 'png', 'pgfplots'] as const;

interface Preview { key: string; svg?: string; png?: string; series: SeriesReport[]; fits: Fit[]; warnings: unknown[] }
interface Fit { panel: number; series: number; n: unknown; coefficients: { term?: string; name?: string; estimate: number; standardError?: number; unit?: string }[] }
interface Problem { text: string; fonts: boolean; density?: { panel: number; series: number } }

const number = (v: string) => (v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

function NumberField({ label, value, onChange }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void }) {
  // The text is kept while typing, so that "-", "0." and an empty field are possible.
  const [text, setText] = useState(value === undefined ? '' : String(value));
  if (number(text) !== value && !(text === '-' || text === '.')) setText(value === undefined ? '' : String(value));
  return <Text label={label} value={text} onChange={(v) => { setText(v); onChange(number(v)); }} />;
}

function AxisFields({ name, axis, onChange }: { name: 'x' | 'y'; axis: Axis; onChange: (a: Axis) => void }) {
  const set = (patch: Axis) => onChange({ ...axis, ...patch });
  return (
    <fieldset className="options">
      <legend>{name === 'x' ? t('Horizontal axis') : t('Vertical axis')}</legend>
      <div className="field-row">
        <Text label={t('Label')} value={axis.label ?? ''} onChange={(label) => set({ label })} />
        <Text label={t('Unit (from the data if empty)')} value={axis.unit ?? ''} onChange={(unit) => set({ unit })} />
      </div>
      <div className="field-row">
        <Select label={t('Scale')} value={axis.scale ?? 'linear'} options={[['linear', t('Linear')], ['log', t('Logarithmic')]]} onChange={(scale) => set({ scale: scale as 'linear' | 'log' })} />
        <NumberField label={t('Minimum')} value={axis.min} onChange={(min) => set({ min })} />
        <NumberField label={t('Maximum')} value={axis.max} onChange={(max) => set({ max })} />
      </div>
    </fieldset>
  );
}

const optionsOf = (list: [string, string][]) => list.map(([v, label]): [string, string] => [v, t(label as never)]);
const LINES: [string, string][] = [['', msg('Automatic')], ['solid', msg('Solid')], ['dashed', msg('Dashed')], ['dotted', msg('Dotted')], ['dashdot', msg('Dash-dot')], ['none', msg('No line')]];
const MARKERS: [string, string][] = [['', msg('Automatic')], ['circle', msg('Circle')], ['square', msg('Square')], ['triangle', msg('Triangle')], ['diamond', msg('Diamond')], ['cross', msg('Cross')], ['plus', msg('Plus')], ['none', msg('No marker')]];

/** Keeps a list of numbers as typed; anything that is not a number is left out of what is sent. */
function Levels({ value, onChange }: { value: number[] | undefined; onChange: (v: number[] | undefined) => void }) {
  const [text, setText] = useState(value?.join(', ') ?? '');
  return (
    <Text
      label={t('Levels, like 1, 2, 5 (automatic if empty)')} value={text}
      onChange={(v) => {
        setText(v);
        const list = v.split(',').map((p) => number(p.trim())).filter((n) => n !== undefined);
        onChange(list.length ? list : undefined);
      }}
    />
  );
}

function WeightFields({ value, columns, onChange }: { value: Weights | undefined; columns: string[]; onChange: (v: Weights | undefined) => void }) {
  const mode = !value ? 'none' : value.kind === 'weight' ? 'weight' : value.fromUncertainty ? 'uncertainty' : value.constant !== undefined ? 'constant' : 'column';
  const sigma = value?.sigma ?? 'absolute';
  const column = value?.column ?? columns[0] ?? '';
  const make = (m: string): Weights | undefined => (m === 'none' ? undefined : m === 'weight' ? { kind: 'weight', column }
    : { kind: 'sigma', sigma, ...(m === 'uncertainty' ? { fromUncertainty: true } : m === 'constant' ? { constant: value?.constant ?? '1' } : { column }) });
  return (
    <>
      <Select
        label={t('Weights')} value={mode} onChange={(m) => onChange(make(m))}
        options={[['none', t('None')], ['column', t('Standard deviation from a column')], ['constant', t('One standard deviation for all rows')], ['uncertainty', t('Uncertainty recorded for y')], ['weight', t('Relative weight from a column')]]}
      />
      {(mode === 'column' || mode === 'weight') && <Select label={t('Weight column')} value={column} options={columns} onChange={(c) => onChange({ ...value, column: c })} />}
      {mode === 'constant' && <Text label={t('Standard deviation')} value={value!.constant!} onChange={(c) => onChange({ ...value, constant: c })} />}
      {value && mode !== 'weight' && <Select label={t('The standard deviations are')} value={sigma} options={[['absolute', t('Absolute')], ['relative', t('Relative')]]} onChange={(v) => onChange({ ...value, sigma: v as Weights['sigma'] })} />}
    </>
  );
}

function StyleFields({ series, onChange }: { series: Series; onChange: (s: Series) => void }) {
  const style = series.style ?? {};
  const set = (patch: Style) => {
    const next = Object.fromEntries(Object.entries({ ...style, ...patch }).filter(([, v]) => v !== '' && v !== undefined));
    onChange({ ...series, style: Object.keys(next).length ? next : undefined });
  };
  const lines = series.type === 'line' || series.type === 'errorbar' || series.type === 'scatter' || series.type === 'fit' || series.type === 'contour';
  const markers = series.type === 'line' || series.type === 'errorbar' || series.type === 'scatter' || series.type === 'fit' || series.type === 'residuals';
  if (series.type === 'heatmap' || series.type === 'density') return null;
  return (
    <div className="field-row">
      {series.type !== 'contour' && <Select label={t('Color')} value={style.color ?? ''} options={optionsOf(COLORS)} onChange={(color) => set({ color })} />}
      {lines && <Select label={t('Line style')} value={style.lineStyle ?? ''} options={optionsOf(LINES)} onChange={(lineStyle) => set({ lineStyle })} />}
      {lines && <NumberField label={t('Line width (pt)')} value={style.lineWidth} onChange={(lineWidth) => set({ lineWidth })} />}
      {markers && <Select label={t('Marker')} value={style.marker ?? ''} options={optionsOf(MARKERS)} onChange={(marker) => set({ marker })} />}
      {markers && <NumberField label={t('Marker size (pt)')} value={style.markerSize} onChange={(markerSize) => set({ markerSize })} />}
    </div>
  );
}

function Annotations({ value, onChange }: { value: Partial<Annotation>[]; onChange: (v: Partial<Annotation>[]) => void }) {
  return (
    <fieldset className="options">
      <legend>{t('Annotations')}</legend>
      {value.map((a, i) => {
        const set = (patch: Partial<Annotation>) => onChange(value.map((b, j) => (j === i ? { ...b, ...patch } : b)));
        return (
          <div key={`${value.length}-${i}`} className="field-row" role="group" aria-label={t('Annotation {number}', { number: i + 1 })}>
            <NumberField label="x" value={a.x} onChange={(x) => set({ x })} />
            <NumberField label="y" value={a.y} onChange={(y) => set({ y })} />
            <Text label={t('Text')} value={a.text ?? ''} onChange={(text) => set({ text })} />
            <IconButton icon="close" label={t('Remove annotation {number}', { number: i + 1 })} onClick={() => onChange(value.filter((_, j) => j !== i))} />
          </div>
        );
      })}
      <Button icon="filePlus" onClick={() => onChange([...value, {}])}>{t('Add an annotation')}</Button>
    </fieldset>
  );
}

function SeriesFields({ series, index, datasets, columns, onChange, onRemove }: {
  series: Series; index: number; datasets: Artifact[]; columns: Columns; onChange: (s: Series) => void; onRemove: () => void;
}) {
  const set = (patch: Partial<Series>) => onChange({ ...series, ...patch });
  const column = (label: string, key: 'x' | 'y' | 'z' | 'column', options = columns.numeric) => (
    <Select label={label} value={series[key] ?? ''} options={[...new Set([...options, ...(series[key] ? [series[key]!] : [])])]} onChange={(v) => set({ [key]: v })} />
  );
  const optional = (label: string, key: 'xError' | 'yError' | 'group', options = columns.numeric) => (
    <Select label={label} value={series[key] ?? ''} options={[['', t('None')], ...options.map((c): [string, string] => [c, c])]} onChange={(v) => set({ [key]: v })} />
  );
  const model = series.type === 'fit' || series.type === 'residuals';
  const starts = formatParameters(series.parameters);
  return (
    <fieldset className="options series" aria-label={t('Series {number}', { number: index + 1 })}>
      <legend>{t('Series {number}', { number: index + 1 })}</legend>
      <div className="field-row">
        <Select label={t('Kind')} value={series.type} options={TYPES.map(([v, label]): [string, string] => [v, t(label as never)])} onChange={(v) => onChange(newSeries(v as SeriesType, series.data, columns, series))} />
        <Select label={t('Data')} value={series.data} options={datasets.map((d): [string, string] => [d.artifactId, d.name ?? d.artifactId])} onChange={(data) => set({ data })} />
        <IconButton icon="close" label={t('Remove series {number}', { number: index + 1 })} onClick={onRemove} />
      </div>
      <div className="field-row">
        {series.type === 'histogram' && <>{column(t('Column'), 'column')}<NumberField label={t('Bins (automatic if empty)')} value={series.bins} onChange={(bins) => set({ bins })} /></>}
        {series.type === 'box' && <Checks label={t('Columns')} all={columns.numeric} chosen={series.columns ?? (series.column ? [series.column] : [])} onChange={(c) => onChange({ type: 'box', data: series.data, columns: c, ...(series.label && { label: series.label }) })} />}
        {series.type !== 'histogram' && series.type !== 'box' && (
          <>{column(t('x column'), 'x', series.type === 'bar' ? columns.all : columns.numeric)}{column(t('y column'), 'y')}</>
        )}
        {(series.type === 'heatmap' || series.type === 'contour') && column(t('z column'), 'z')}
        {series.type === 'errorbar' && <>{optional(t('x error column'), 'xError')}{optional(t('y error column'), 'yError')}</>}
        {series.type === 'bar' && optional(t('y error column'), 'yError')}
      </div>
      {model && (
        <div className="field-row">
          <Select
            label={t('Model')} value={series.model ?? 'linear'} onChange={(m) => set({ model: m, degree: m === 'polynomial' ? 2 : undefined, expression: undefined, parameters: undefined })}
            options={[['linear', t('Straight line')], ['polynomial', t('Polynomial')], ['exponential', t('Exponential')], ['logarithmic', t('Logarithm')], ['power', t('Power law')], ['custom', t('Own expression')]]}
          />
          {series.model === 'polynomial' && <NumberField label={t('Degree')} value={series.degree} onChange={(degree) => set({ degree })} />}
          {series.type === 'fit' && <Select label={t('Band')} value={series.band ?? 'none'} options={[['none', t('None')], ['confidence', t('Confidence band')], ['prediction', t('Prediction band')]]} onChange={(band) => set({ band: band as Series['band'] })} />}
          {series.type === 'fit' && series.band && series.band !== 'none' && <Select label={t('Confidence level')} value={String(series.level ?? 0.95)} options={['0.9', '0.95', '0.99']} onChange={(v) => set({ level: Number(v) })} />}
          <Select label={t('Rows with missing values')} value={series.missing ?? 'error'} options={[['error', t('Stop')], ['exclude', t('Leave out and list them')]]} onChange={(missing) => set({ missing: missing as Series['missing'] })} />
        </div>
      )}
      {model && (
        <div className="field-row">
          <WeightFields value={series.weights} columns={columns.numeric} onChange={(weights) => set({ weights })} />
          {series.model === 'custom' && <Text label={t('Expression in the x column')} value={series.expression ?? ''} onChange={(expression) => set({ expression })} />}
          {series.model !== 'linear' && series.model !== 'polynomial' && <Parameters text={starts} onChange={(parameters) => set({ parameters })} />}
        </div>
      )}
      {series.type === 'density' && (
        <div className="field-row">
          <NumberField label={t('Bins along x (200 if empty)')} value={series.bins} onChange={(bins) => set({ bins })} />
          <NumberField label={t('Bins along y (200 if empty)')} value={series.binsY} onChange={(binsY) => set({ binsY })} />
          <Select label={t('Count scale')} value={series.scale ?? 'log'} options={[['log', t('Logarithmic')], ['linear', t('Linear')]]} onChange={(scale) => set({ scale: scale as Series['scale'] })} />
          <Select label={t('Colour map')} value={series.colormap ?? 'viridis'} options={['viridis', 'cividis']} onChange={(colormap) => set({ colormap })} />
        </div>
      )}
      {(series.type === 'heatmap' || series.type === 'contour') && (
        <div className="field-row">
          <Select label={t('Colour map')} value={series.colormap ?? 'viridis'} options={['viridis', 'cividis', 'gray', 'coolwarm']} onChange={(colormap) => set({ colormap })} />
          {series.type === 'contour' && <NumberField label={t('Number of levels (automatic if empty)')} value={series.levelCount} onChange={(levelCount) => set({ levelCount })} />}
          {series.type === 'contour' && <Levels value={series.levels} onChange={(levels) => set({ levels })} />}
        </div>
      )}
      <div className="field-row">
        <Text label={t('Legend text')} value={series.label ?? ''} onChange={(label) => set({ label })} />
      </div>
      <StyleFields series={series} onChange={onChange} />
    </fieldset>
  );
}

function Parameters({ text, onChange }: { text: string; onChange: (p: Series['parameters']) => void }) {
  const [value, setValue] = useState(text);
  return (
    <Text
      label={t('Parameters, like a=1, b=0.5[0;2]')} value={value}
      onChange={(v) => {
        setValue(v);
        const parameters = parseParameters(v);
        onChange(parameters.length ? parameters : undefined);
      }}
    />
  );
}

function Counts({ series }: { series: SeriesReport[] }) {
  return (
    <>
    <div className="table-scroll counts" tabIndex={0} role="group" aria-label={t('Points of each series')}>
      <table className="table">
        <thead>
          <tr><th>{t('Panel')}</th><th>{t('Series')}</th><th>{t('Drawn')}</th><th>{t('Missing')}</th><th>{t('Not finite')}</th><th>{t('Not positive on a log axis')}</th><th>{t('Outside the axis limits')}</th></tr>
        </thead>
        <tbody>
          {series.map((s) => (
            <tr key={`${s.panel}-${s.series}`}>
              <td>{s.panel}</td><th scope="row">{s.series}</th><td>{s.plotted}</td>
              {REASONS.map((r) => <td key={r} className={droppedBy(s, r) ? 'left-out' : undefined}>{droppedBy(s, r)}</td>)}
              <td className={s.outOfRange ? 'left-out' : undefined}>{s.outOfRange?.count ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {series.map((s) => s.density && (
      <p key={`${s.panel}-${s.series}`} className="hint">
        {t('Density of series {series} in panel {panel}: {nx} × {ny} bins of {dx} × {dy}, at most {max} points in a bin, {outside} outside the bins.', {
          series: s.series, panel: s.panel, nx: s.density.bins[0], ny: s.density.bins[1],
          dx: show(s.density.binSize[0]), dy: show(s.density.binSize[1]), max: s.density.maxCount.toLocaleString(), outside: s.density.outside,
        })}
      </p>
    ))}
    </>
  );
}

function Designer({ start, artifact }: { start: Figure; artifact?: Artifact }) {
  const artifacts = useApp((s) => s.status!.artifacts);
  const readOnly = useApp((s) => s.status!.readOnly);
  const revision = useApp((s) => s.revision);
  const datasets = artifacts.filter(isDataset);
  const columns = useColumns(datasets.map((d) => d.artifactId));
  const [figure, setFigure] = useState(start);
  const [panel, setPanel] = useState(0);
  const [outputId, setOutputId] = useState(artifact?.artifactId ?? '');
  const [formats, setFormats] = useState<string[]>(() => (artifact ? FORMATS.filter((f) => artifacts.some((a) => a.artifactId === `${artifact.artifactId}-${f}`)) : []));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [actual, setActual] = useState(false);
  const [busy, setBusy] = useState(false);

  const current: Panel = figure.panels[panel] ?? figure.panels[0]!;
  const setPanelPatch = (patch: Partial<Panel>) => setFigure((f) => ({ ...f, panels: f.panels.map((p, i) => (i === panel ? { ...p, ...patch } : p)) }));
  const config = useMemo(() => toConfig(figure), [figure]);
  const key = config ? JSON.stringify({ datasets: datasetsOf(figure), config }) : '';

  const [saved] = useState(() => (artifact ? key : ''));
  const [published, setPublished] = useState(saved);
  const dirty = key !== published && key !== '';
  useEffect(() => { useApp.setState({ unsaved: dirty }); }, [dirty]);
  useEffect(() => () => useApp.setState({ unsaved: false }), []);

  useEffect(() => {
    setProblem(null);
    if (!key) {
      setPreview(null);
      return;
    }
    let live = true;
    let requestId = '';
    const timer = setTimeout(() => {
      requestId = crypto.randomUUID();
      call('analysisFigurePreview', JSON.parse(key) as { datasets: Record<string, string>; config: Record<string, unknown> }, requestId).then(
        (r) => {
          requestId = '';
          if (live) setPreview({ ...(r as unknown as Omit<Preview, 'key'>), key });
        },
        (e: unknown) => {
          requestId = '';
          if (live) setProblem(refused(e));
        },
      );
    }, 500);
    // A preview that is no longer wanted is cancelled, so that the worker is free for the next one.
    return () => { live = false; clearTimeout(timer); if (requestId) void cancel(requestId); };
  }, [key, revision]);

  const refused = (e: unknown): Problem => {
    const d = toBackendError(e).detail as { workerCode?: string; suggest?: string; panel?: number; series?: number } | undefined;
    const offer = d?.workerCode === 'limit.plot' && d.suggest === 'density' && d.panel !== undefined && d.series !== undefined;
    return { text: explain(e), fonts: d?.workerCode === 'plot.missing_glyphs', ...(offer && { density: { panel: d.panel!, series: d.series! } }) };
  };

  // Panels that no longer fit are only dropped with the user's consent.
  const changeLayout = async (value: string) => {
    const [rows, cols] = value.split('×').map(Number) as [number, number];
    const lost = lostPanels(figure, rows, cols);
    if (lost.length && !(await confirmAction(t('Remove panels?'), t('This layout has no room for panel {panels}. Their series, annotations and axis settings would be removed.', { panels: lost.join(', ') }), t('Remove them'), true))) return;
    setFigure(withLayout(figure, rows, cols));
    setPanel(0);
  };

  const publish = async (overwrite = false) => {
    setBusy(true);
    const label = t('Publish {name}', { name: outputId });
    const args = JSON.parse(key) as { datasets: Record<string, string>; config: Record<string, unknown> };
    try {
      await tracked(label, 'analysisPublishFigure', { ...args, outputId, formats: formats.filter((f) => offered.includes(f)) as ('svg' | 'png' | 'pgfplots')[], overwrite });
      setPublished(key);
      useApp.setState({ unsaved: false });
      await refresh();
      await select(outputId);
    } catch (e) {
      report(label, e);
      setProblem({ text: t('{error} Earlier published files were kept as they were.', { error: explain(e) }), fonts: false });
      await refresh();
      if (!overwrite && toBackendError(e).code === 'conflict'
        && await confirmAction(t('The output was edited'), t('{error} Replace it with the computed result?', { error: explain(e) }), t('Replace'), true)) {
        await publish(true);
      }
    } finally {
      setBusy(false);
    }
  };

  // a figure with very many points comes as a picture, which the window can show without stalling
  const image = useMemo(() => (!preview ? null : preview.png ? `data:image/png;base64,${preview.png}` : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg ?? '')}`), [preview]);
  // pgfplots cannot hold the bins of a density
  const offered: string[] = FORMATS.filter((f) => f !== 'pgfplots' || !figure.panels.some((p) => p.series.some((s) => s.type === 'density')));
  const none: Columns = { all: [], numeric: [] };
  const first = datasets[0]?.artifactId;
  const taken = !artifact && artifacts.some((a) => a.artifactId === outputId);
  const shown = preview && preview.key === key && !problem;
  return (
    <div className="designer">
      <form className="designer-form" aria-label={t('Figure settings')} onSubmit={(e) => e.preventDefault()}>
        {!datasets.length && <Notice tone="info">{t('Import data before making a figure.')}</Notice>}
        <fieldset className="options">
          <legend>{t('Size and text')}</legend>
          <div className="field-row">
            <NumberField label={t('Width (mm)')} value={figure.size.width} onChange={(v) => v && setFigure({ ...figure, size: { ...figure.size, width: v } })} />
            <NumberField label={t('Height (mm)')} value={figure.size.height} onChange={(v) => v && setFigure({ ...figure, size: { ...figure.size, height: v } })} />
            <NumberField label={t('DPI')} value={figure.dpi} onChange={(v) => v && setFigure({ ...figure, dpi: v })} />
          </div>
          <div className="field-row">
            <NumberField label={t('Font size (pt)')} value={figure.font.size} onChange={(v) => v && setFigure({ ...figure, font: { ...figure.font, size: v } })} />
            <Text label={t('Font (default if empty)')} value={figure.font.family ?? ''} list="fonts" onChange={(family) => setFigure({ ...figure, font: { ...figure.font, family } })} />
            <datalist id="fonts">{['DejaVu Sans', 'DejaVu Serif', 'NanumGothic', 'NanumMyeongjo', 'Malgun Gothic', 'AppleGothic', 'Noto Sans KR', 'Times New Roman', 'Arial'].map((f) => <option key={f} value={f} />)}</datalist>
          </div>
          <div className="field-row">
            <Select label={t('Subplots (rows × columns)')} value={`${figure.layout.rows}×${figure.layout.columns}`} options={LAYOUTS} onChange={(v) => void changeLayout(v)} />
            <Select label={t('Points that a log axis cannot show')} value={figure.nonPositiveOnLog} options={[['error', t('Stop')], ['exclude', t('Leave out and count them')]]} onChange={(v) => setFigure({ ...figure, nonPositiveOnLog: v as Figure['nonPositiveOnLog'] })} />
          </div>
        </fieldset>
        {figure.panels.length > 1 && (
          <Select label={t('Panel being edited')} value={String(panel)} options={figure.panels.map((_, i): [string, string] => [String(i), String(i + 1)])} onChange={(v) => setPanel(Number(v))} />
        )}
        {current.series.map((series, i) => (
          <SeriesFields
            key={`${panel}-${i}-${series.type}-${series.data}`} series={series} index={i} datasets={datasets} columns={columns[series.data] ?? none}
            onChange={(next) => setPanelPatch({ series: current.series.map((s, j) => (j === i ? next : s)) })}
            onRemove={() => setPanelPatch({ series: current.series.filter((_, j) => j !== i) })}
          />
        ))}
        <Button icon="filePlus" disabled={!first || !columns[current.series.at(-1)?.data ?? first]} onClick={() => {
          const last = current.series.at(-1);
          const data = last?.data ?? first!;
          setPanelPatch({ series: [...current.series, newSeries(last?.type ?? 'scatter', data, columns[data]!, last && { type: last.type, data, x: last.x, y: last.y })] });
        }}
        >{t('Add a series')}</Button>
        <AxisFields key={`x${panel}`} name="x" axis={current.x ?? {}} onChange={(x) => setPanelPatch({ x })} />
        <AxisFields key={`y${panel}`} name="y" axis={current.y ?? {}} onChange={(y) => setPanelPatch({ y })} />
        <Annotations key={`a${panel}`} value={current.annotations ?? []} onChange={(annotations) => setPanelPatch({ annotations: annotations.length ? annotations : undefined })} />
        <fieldset className="options">
          <legend>{t('Panel')}</legend>
          <div className="field-row">
            <Text label={t('Title')} value={current.title ?? ''} onChange={(title) => setPanelPatch({ title })} />
            <Select label={t('Legend')} value={current.legend ?? 'best'} options={[['none', t('None')], ['best', t('Best place')], ['upper left', t('Upper left')], ['upper right', t('Upper right')], ['lower left', t('Lower left')], ['lower right', t('Lower right')]]} onChange={(legend) => setPanelPatch({ legend })} />
          </div>
          <label className="check"><input type="checkbox" checked={current.grid ?? false} onChange={(e) => setPanelPatch({ grid: e.target.checked })} />{t('Grid lines')}</label>
        </fieldset>
      </form>

      <section className="designer-preview" aria-label={t('Preview')} tabIndex={0}>
        <div className="view-head">
          <span className="hint">{t('{width} × {height} mm', { width: figure.size.width, height: figure.size.height })}</span>
          <label className="check"><input type="checkbox" checked={actual} onChange={(e) => setActual(e.target.checked)} />{t('Printed size')}</label>
          <span className="toolbar-spacer" />
          <span className="hint" role="status">{!key ? '' : problem ? t('No preview') : shown ? t('Preview up to date') : t('Drawing…')}</span>
        </div>
        {!key && <p className="empty">{t('Add a series to see the figure.')}</p>}
        {problem && (
          <Notice tone="error">
            <p>{problem.text}</p>
            {problem.density && <Button onClick={() => { const { panel: p, series } = problem.density!; setFigure((f) => asDensity(f, p, series)); }}>{t('Show as point density')}</Button>}
            {problem.fonts && <p>{t('Install a TrueType font with these characters, such as NanumGothic, and draw again. Malgun Gothic comes with Windows and AppleGothic with macOS. Or write the labels in Latin letters.')}</p>}
          </Notice>
        )}
        {preview && key && (
          <div className={`paper${shown ? '' : ' outdated'}`}>
            <img
              alt={t('Preview of the figure')} src={image!} decoding="async"
              style={actual ? { width: `${figure.size.width}mm` } : { width: '100%', maxWidth: `${figure.size.width * 2}mm` }}
            />
          </div>
        )}
        {shown && (
          <>
            {preview.warnings.map((w, i) => <Notice key={i} tone="warning">{warningText(w)}</Notice>)}
            <Counts series={preview.series} />
            {preview.fits.map((f) => (
              <p key={`${f.panel}-${f.series}`} className="hint">
                {t('Fit of series {series} in panel {panel}', { series: f.series, panel: f.panel })}: n = {typeof f.n === 'number' ? f.n : JSON.stringify(f.n)}
                {f.coefficients.map((c) => `, ${c.term ?? c.name} = ${show(c.estimate)}${c.standardError === undefined ? '' : ` ± ${show(c.standardError)}`}`).join('')}
              </p>
            ))}
          </>
        )}
        <fieldset className="options publish">
          <legend>{t('Publish')}</legend>
          <div className="field-row">
            <Text label={t('Name of the figure (identifier)')} value={outputId} onChange={(v) => setOutputId(v)} error={!outputId || validId(outputId) ? null : t('Use lower-case letters, digits, dot, hyphen or underscore.')} />
            <Checks label={t('Also write (besides PDF)')} all={offered} chosen={formats} onChange={setFormats} />
            <Button tone="primary" icon="upload" disabled={!shown || busy || readOnly || !validId(outputId)} onClick={() => void publish()}>{t('Publish')}</Button>
          </div>
          {taken && <Notice tone="warning">{t('This name is in use already.')}</Notice>}
          <p className="hint">{t('Writes the PDF, its settings and the plotted data to the figures folder; it can be generated again from them.')}</p>
          {!outputId && first && <Button onClick={() => setOutputId(idFrom(`${first}-figure`))}>{t('Suggest a name')}</Button>}
        </fieldset>
      </section>
    </div>
  );
}

/** A new figure, or a published one opened from its recorded settings. */
export function FigureDesigner({ artifact }: { artifact?: Artifact }) {
  const [start, setStart] = useState<Figure | null>(() => (artifact ? null : newFigure()));
  const [error, setError] = useState<string | null>(null);
  const id = artifact?.artifactId;
  useEffect(() => {
    if (!id) return;
    let live = true;
    call('analysisRead', { artifactId: `${id}-config` }).then(
      (r) => live && setStart(fromConfig(r.text)),
      (e: unknown) => live && setError(explain(e)),
    );
    return () => { live = false; };
  }, [id]);
  return (
    <div className="view">
      {artifact ? <ArtifactHead artifact={artifact} /> : <div className="view-head"><h2>{t('New figure')}</h2></div>}
      {error && <Notice tone="error">{error}</Notice>}
      {start && <Designer start={start} artifact={artifact} />}
    </div>
  );
}
