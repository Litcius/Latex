/** Plot builder: a data file (or inline values) to a PGFPlots figure, with a live preview. */
import { escapeLatex } from '@litcius/latex-model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type BuildOutput, rootPath } from '../../lib/builderApply';
import { drawingEdits, locateDrawing, wrapDrawing, type Wrapper } from '../../lib/drawn';
import { exportDrawing, exportPdf } from '../../lib/exportDrawing';
import { reportPdfExport } from '../../state/drawingExport';
import { basename, extension } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { FileNode } from '../../platform/types';
import { type BuilderRequest, closeBuilder } from '../../state/builder';
import { revealSource } from '../../state/editor';
import { projectId, useProject } from '../../state/project';
import { useUi } from '../../state/ui';
import { BuilderShell, Unsupported } from '../../ui/BuilderShell';
import { Button } from '../../ui/controls';
import { rootDir, texPath } from '../figure/files';
import { isNumeric, readTable, type Table, tableOfRows } from './data';
import { generate, plotProblem, recognize } from './pgf';
import { Annotations, AxisPanel, SeriesList } from './Panels';
import { PlotPreview } from './Preview';
import { emptyConfig, newSeries, type PlotConfig, type PlotType } from './types';
import './plot.css';
import { t } from '../../i18n';

const INLINE_ROWS = 500;

const dataFiles = (node: FileNode | null): string[] => {
  if (!node) return [];
  if (node.kind === 'file') return ['csv', 'tsv', 'dat'].includes(extension(node.path)) ? [node.path] : [];
  return (node.children ?? []).flatMap(dataFiles);
};

interface Base { config: PlotConfig; at: Wrapper | null; edited: boolean; caption: string; label: string }

function load(request: BuilderRequest): Base | { reason: string } {
  const { object, text } = request;
  if (!object) return { config: emptyConfig(), at: null, edited: false, caption: '', label: '' };
  const at = locateDrawing(text.slice(object.from, object.to));
  if ('reason' in at) return at;
  const found = recognize(at.code);
  if ('reason' in found) return found;
  return { ...found, at, caption: at.caption?.value ?? '', label: at.label?.value ?? '' };
}

export default function PlotBuilder({ request }: { request: BuilderRequest }) {
  const base = useMemo(() => load(request), [request]);
  if ('reason' in base) return <Unsupported request={request} title={t('Plot builder')} reason={base.reason} />;
  return <Builder request={request} base={base} />;
}

/** Picks an x column and a first series for freshly chosen data. */
function fit(config: PlotConfig, table: Table): PlotConfig {
  const has = (c: string) => table.columns.includes(c);
  if (has(config.x) && config.series.length && config.series.every((s) => has(s.column))) return config;
  const numeric = table.columns.filter((c) => isNumeric(table, c));
  const x = table.columns[0] ?? '';
  const y = numeric.find((c) => c !== x) ?? numeric[0];
  return { ...config, x, series: y ? [newSeries(y, 0)] : [], xlabel: config.xlabel || (table.header ? escapeLatex(x) : '') };
}

function Builder({ request, base }: { request: BuilderRequest; base: Base }) {
  const [config, setConfig] = useState(base.config);
  const [caption, setCaption] = useState(base.caption);
  const [label, setLabel] = useState(base.label);
  const [replace, setReplace] = useState(!base.edited);
  const [loaded, setLoaded] = useState<{ path: string; table: Table | null; error: string | null } | null>(null);
  const preview = useRef<SVGSVGElement>(null);
  const tree = useProject((s) => s.tree);
  const files = useMemo(() => dataFiles(tree), [tree]);
  const path = config.source?.kind === 'file' ? config.source.path : null;

  useEffect(() => {
    if (path === null) return;
    let live = true;
    void backend().call('fsReadText', { projectId: projectId(), path }).then(
      (file) => {
        if (!live) return;
        const table = readTable(file.text);
        setLoaded({ path, table, error: null });
        setConfig((c) => fit(c, table));
      },
      (e) => live && setLoaded({ path, table: null, error: `${path}: ${errorMessage(e)}` }),
    );
    return () => { live = false; };
  }, [path]);

  const table = useMemo(() => {
    if (config.source?.kind === 'inline') return tableOfRows(config.source.columns, config.source.rows);
    return loaded && loaded.path === path ? loaded.table : null;
  }, [config.source, loaded, path]);
  const set = (patch: Partial<PlotConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const problem = plotProblem(config, table) ?? (loaded?.path === path ? loaded?.error : null) ?? null;
  const dirty = JSON.stringify([config, caption, label]) !== JSON.stringify([base.config, base.caption, base.label]);

  let output: BuildOutput | null = null;
  let source = '';
  if (table && !problem) {
    const texFile = path === null ? null : texPath(path, rootDir(rootPath()));
    const { code, packages } = generate(config, table, texFile);
    source = base.at && !base.at.figure ? code : wrapDrawing(code, caption, label);
    if (replace) {
      const object = request.object;
      output = object
        // histograms are computed here, so "Apply" also refreshes them after the data changed
        ? { block: true, packages, edits: drawingEdits(request.text.slice(object.from, object.to), object.from, base.at!, code, caption, label) }
        : { block: true, packages, insert: source };
    }
  }

  const choose = (value: string) => set({ source: value ? { kind: 'file', path: value } : null });
  const setInline = (on: boolean) => {
    if (on && table) set({ source: { kind: 'inline', columns: table.columns, rows: table.rows } });
    else set({ source: null });
  };
  const stemOf = () => (path ? basename(path).replace(/\.[^.]*$/, '') : 'plot').replace(/[^A-Za-z0-9_-]+/g, '-');
  const save = async (type: 'svg' | 'png') => {
    if (!preview.current) return;
    try {
      useUi.getState().notify(t('Saved {path}', { path: await exportDrawing(preview.current, stemOf(), type) }));
    } catch (e) {
      useUi.getState().notify(t('Could not export: {error}', { error: errorMessage(e) }), 'error');
    }
  };
  const savePdf = async () => {
    if (!table) return;
    // the standalone compile sees no project file, so the values go into it
    const inline = { ...config, source: { kind: 'inline' as const, columns: table.columns, rows: table.rows } };
    const made = generate(inline, table, null);
    await reportPdfExport(() => exportPdf(made.code, made.packages, stemOf()), () => void savePdf());
  };
  const editSource = () => {
    const before = request.text.slice(0, request.object!.from).split('\n');
    closeBuilder();
    void revealSource(request.path, before.length, before[before.length - 1]!.length + 1);
  };

  return (
    <BuilderShell
      request={request} title={t('Plot builder')} output={output} source={source} dirty={dirty}
      problem={base.edited && !replace ? null : problem}
    >
      {base.edited && !replace && (
        <div className="banner banner-warning" role="alert">
          <p>{t('This plot’s code was edited by hand, so it no longer matches the builder’s settings. Applying would replace your edits.')}</p>
          <Button onClick={editSource}>{t('Edit source')}</Button>
          <Button onClick={() => setReplace(true)}>{t('Replace my edits')}</Button>
        </div>
      )}
      {table && (
        <>
          <div className="plot-stage"><PlotPreview ref={preview} config={config} table={table} /></div>
          <div className="tool-row">
            <Button disabled={Boolean(problem)} onClick={() => void save('svg')}>{t('Export SVG')}</Button>
            <Button disabled={Boolean(problem)} onClick={() => void save('png')}>{t('Export PNG')}</Button>
            <Button disabled={Boolean(problem)} onClick={() => void savePdf()}>{t('Export PDF file')}</Button>
          </div>
        </>
      )}
      <div className="builder-options">
        <div className="props">
          <label className="field">
            <span>{t('Plot type')}</span>
            <select value={config.type} onChange={(e) => set({ type: e.target.value as PlotType })}>
              <option value="line">{t('Line')}</option><option value="scatter">{t('Scatter')}</option>
              <option value="bar">{t('Bar')}</option><option value="histogram">{t('Histogram')}</option>
            </select>
          </label>
          {config.source?.kind !== 'inline' && (
            <label className="field">
              <span>{t('Data file')}</span>
              <select value={path ?? ''} onChange={(e) => choose(e.target.value)} data-autofocus>
                <option value="">{t('Choose a CSV or TSV file…')}</option>
                {path && !files.includes(path) && <option value={path}>{t('{path} (missing)', { path })}</option>}
                {files.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>
          )}
          {table && config.type !== 'histogram' && (
            <label className="field">
              <span>{t('X column')}</span>
              <select value={config.x} onChange={(e) => set({ x: e.target.value })}>
                {table.columns.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          {config.type === 'histogram' && (
            <label className="field">
              <span>{t('Bins')}</span>
              <input type="number" min={1} max={200} value={config.bins} onChange={(e) => set({ bins: Number(e.target.value) })} />
            </label>
          )}
          <label title={t('Writes the values into the LaTeX source; later changes to the file are then not picked up.')}>
            <input
              type="checkbox" checked={config.source?.kind === 'inline'}
              disabled={!table || (config.source?.kind !== 'inline' && table.rows.length > INLINE_ROWS)}
              onChange={(e) => setInline(e.target.checked)}
            />
            {' '}{t('Copy values into the document')}
          </label>
        </div>
        {!files.length && !config.source && <p className="hint">{t('Add a .csv or .tsv file to the project (drag it onto the file list) to plot it.')}</p>}
        {config.type === 'histogram' && <p className="hint">{t('Bar heights are computed now and written into the source. Reopen and apply to recompute them after the data changes.')}</p>}
        {table && (
          <>
            <SeriesList config={config} table={table} set={set} />
            <AxisPanel config={config} set={set} />
            <Annotations config={config} set={set} />
            {(!base.at || base.at.figure) && (
              <div className="props">
                <label className="field field-wide"><span>{t('Caption')}</span><input value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
                <label className="field"><span>{t('Label')}</span><input value={label} placeholder="fig:plot" onChange={(e) => setLabel(e.target.value)} /></label>
              </div>
            )}
          </>
        )}
      </div>
    </BuilderShell>
  );
}
