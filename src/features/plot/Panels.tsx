/** The controls of the plot builder. */
import { escapeLatex } from '@litcius/latex-model';
import { Button, IconButton } from '../../ui/controls';
import { isNumeric, type Table } from './data';
import { type LineStyle, type MarkStyle, newSeries, PALETTE, type PlotConfig, type Series } from './types';

type Set = (patch: Partial<PlotConfig>) => void;

const LINES: [LineStyle, string][] = [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['densely dashdotted', 'Dash-dot']];
const MARKS: [MarkStyle, string][] = [['none', 'None'], ['*', 'Circle'], ['square*', 'Square'], ['triangle*', 'Triangle'], ['diamond*', 'Diamond'], ['x', 'Cross']];

export function Text({ label, value, onChange, wide }: { label: string; value: string; onChange(v: string): void; wide?: boolean }) {
  return (
    <label className={`field${wide ? ' field-wide' : ''}`}>
      <span>{label}</span>
      <input value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange(v: T): void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
    </label>
  );
}

export function SeriesList({ config, table, set }: { config: PlotConfig; table: Table; set: Set }) {
  const numeric = table.columns.filter((c) => isNumeric(table, c));
  const change = (i: number, patch: Partial<Series>) => set({ series: config.series.map((s, n) => (n === i ? { ...s, ...patch } : s)) });
  const add = () => {
    const used = config.series.map((s) => s.column);
    const next = numeric.find((c) => c !== config.x && !used.includes(c)) ?? numeric[0];
    if (next) set({ series: [...config.series, newSeries(next, config.series.length)] });
  };
  const columns = numeric.map((c): [string, string] => [c, c]);
  const styled = config.type === 'line' || config.type === 'scatter';
  return (
    <fieldset className="plot-series">
      <legend>Series</legend>
      {config.series.map((s, i) => (
        <div className="props" role="group" aria-label={`Series ${i + 1}`} key={i}>
          <Select
            label={config.type === 'histogram' ? 'Values' : 'Y column'} value={s.column} options={columns}
            onChange={(column) => change(i, { column, label: s.label === escapeLatex(s.column) ? escapeLatex(column) : s.label })}
          />
          {config.type !== 'histogram' && (
            <Select label="Error bars" value={s.error ?? ''} options={[['', 'None'], ...columns]} onChange={(v) => change(i, { error: v || null })} />
          )}
          <Text label="Legend entry" value={s.label} onChange={(label) => change(i, { label })} />
          <Select label="Colour" value={String(s.color)} options={PALETTE.map((p, n) => [String(n), p.label])} onChange={(v) => change(i, { color: Number(v) })} />
          {config.type === 'line' && <Select label="Line" value={s.line} options={LINES} onChange={(line) => change(i, { line })} />}
          {styled && <Select label="Marker" value={s.mark} options={MARKS} onChange={(mark) => change(i, { mark })} />}
          <IconButton icon="close" label={`Remove series ${i + 1}`} onClick={() => set({ series: config.series.filter((_, n) => n !== i) })} />
        </div>
      ))}
      <Button tone="quiet" disabled={!numeric.length || config.series.length >= PALETTE.length} onClick={add}>Add series</Button>
    </fieldset>
  );
}

export function AxisPanel({ config, set }: { config: PlotConfig; set: Set }) {
  const histogram = config.type === 'histogram';
  return (
    <div className="props">
      <Text label="Title" value={config.title} onChange={(title) => set({ title })} />
      <Text label="X label" value={config.xlabel} onChange={(xlabel) => set({ xlabel })} />
      <Text label="X unit" value={config.xunit} onChange={(xunit) => set({ xunit })} />
      <Text label="Y label" value={config.ylabel} onChange={(ylabel) => set({ ylabel })} />
      <Text label="Y unit" value={config.yunit} onChange={(yunit) => set({ yunit })} />
      <Select
        label="Legend" value={config.legend} onChange={(legend) => set({ legend })}
        options={[['north west', 'Top left'], ['north east', 'Top right'], ['south west', 'Bottom left'], ['south east', 'Bottom right'], ['outer north east', 'Outside'], ['none', 'Hidden']]}
      />
      {!histogram && <label><input type="checkbox" checked={config.xlog} onChange={(e) => set({ xlog: e.target.checked })} /> Log x</label>}
      {!histogram && <label><input type="checkbox" checked={config.ylog} onChange={(e) => set({ ylog: e.target.checked })} /> Log y</label>}
      <label><input type="checkbox" checked={config.grid} onChange={(e) => set({ grid: e.target.checked })} /> Grid</label>
    </div>
  );
}

export function Annotations({ config, set }: { config: PlotConfig; set: Set }) {
  const change = (i: number, patch: object) => set({ annotations: config.annotations.map((a, n) => (n === i ? { ...a, ...patch } : a)) });
  return (
    <fieldset className="plot-series">
      <legend>Annotations</legend>
      {config.annotations.map((a, i) => (
        <div className="props" role="group" aria-label={`Annotation ${i + 1}`} key={i}>
          <Text label="Text" value={a.text} onChange={(text) => change(i, { text })} />
          {(['x', 'y'] as const).map((axis) => (
            <label className="field" key={axis}>
              <span>At {axis}</span>
              <input type="number" step="any" value={a[axis]} onChange={(e) => change(i, { [axis]: Number(e.target.value) || 0 })} />
            </label>
          ))}
          <IconButton icon="close" label={`Remove annotation ${i + 1}`} onClick={() => set({ annotations: config.annotations.filter((_, n) => n !== i) })} />
        </div>
      ))}
      <Button tone="quiet" onClick={() => set({ annotations: [...config.annotations, { x: 0, y: 0, text: 'Note' }] })}>Add annotation</Button>
    </fieldset>
  );
}
