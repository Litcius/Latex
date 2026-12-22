/** The controls of the plot builder. */
import { escapeLatex } from '@litcius/latex-model';
import { Button, IconButton } from '../../ui/controls';
import { isNumeric, type Table } from './data';
import { type LineStyle, type MarkStyle, newSeries, PALETTE, type PlotConfig, type Series } from './types';
import { t, msg, type MessageKey, tMessage } from '../../i18n';

type Set = (patch: Partial<PlotConfig>) => void;

const LINES: [LineStyle, MessageKey][] = [['solid', msg('Solid')], ['dashed', msg('Dashed')], ['dotted', msg('Dotted')], ['densely dashdotted', msg('Dash-dot')]];
const MARKS: [MarkStyle, MessageKey][] = [['none', msg('None')], ['*', msg('Circle')], ['square*', msg('Square')], ['triangle*', msg('Triangle')], ['diamond*', msg('Diamond')], ['x', msg('Cross')]];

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
      <legend>{t('Series')}</legend>
      {config.series.map((s, i) => (
        <div className="props" role="group" aria-label={t('Series {n}', { n: i + 1 })} key={i}>
          <Select
            label={config.type === 'histogram' ? t('Values') : t('Y column')} value={s.column} options={columns}
            onChange={(column) => change(i, { column, label: s.label === escapeLatex(s.column) ? escapeLatex(column) : s.label })}
          />
          {config.type !== 'histogram' && (
            <Select label={t('Error bars')} value={s.error ?? ''} options={[['', t('None')], ...columns]} onChange={(v) => change(i, { error: v || null })} />
          )}
          <Text label={t('Legend entry')} value={s.label} onChange={(label) => change(i, { label })} />
          <Select label={t('Colour')} value={String(s.color)} options={PALETTE.map((p, n) => [String(n), tMessage(p.label)])} onChange={(v) => change(i, { color: Number(v) })} />
          {config.type === 'line' && <Select label={t('Line')} value={s.line} options={LINES.map(([v, name]) => [v, t(name)])} onChange={(line) => change(i, { line })} />}
          {styled && <Select label={t('Marker')} value={s.mark} options={MARKS.map(([v, name]) => [v, t(name)])} onChange={(mark) => change(i, { mark })} />}
          <IconButton icon="close" label={t('Remove series {n}', { n: i + 1 })} onClick={() => set({ series: config.series.filter((_, n) => n !== i) })} />
        </div>
      ))}
      <Button tone="quiet" disabled={!numeric.length || config.series.length >= PALETTE.length} onClick={add}>{t('Add series')}</Button>
    </fieldset>
  );
}

export function AxisPanel({ config, set }: { config: PlotConfig; set: Set }) {
  const histogram = config.type === 'histogram';
  return (
    <div className="props">
      <Text label={t('Title')} value={config.title} onChange={(title) => set({ title })} />
      <Text label={t('X label')} value={config.xlabel} onChange={(xlabel) => set({ xlabel })} />
      <Text label={t('X unit')} value={config.xunit} onChange={(xunit) => set({ xunit })} />
      <Text label={t('Y label')} value={config.ylabel} onChange={(ylabel) => set({ ylabel })} />
      <Text label={t('Y unit')} value={config.yunit} onChange={(yunit) => set({ yunit })} />
      <Select
        label={t('Legend')} value={config.legend} onChange={(legend) => set({ legend })}
        options={[['north west', t('Top left')], ['north east', t('Top right')], ['south west', t('Bottom left')], ['south east', t('Bottom right')], ['outer north east', t('Outside')], ['none', t('Hidden')]]}
      />
      {!histogram && <label><input type="checkbox" checked={config.xlog} onChange={(e) => set({ xlog: e.target.checked })} />{' '}{t('Log x')}</label>}
      {!histogram && <label><input type="checkbox" checked={config.ylog} onChange={(e) => set({ ylog: e.target.checked })} />{' '}{t('Log y')}</label>}
      <label><input type="checkbox" checked={config.grid} onChange={(e) => set({ grid: e.target.checked })} />{' '}{t('Grid')}</label>
    </div>
  );
}

export function Annotations({ config, set }: { config: PlotConfig; set: Set }) {
  const change = (i: number, patch: object) => set({ annotations: config.annotations.map((a, n) => (n === i ? { ...a, ...patch } : a)) });
  return (
    <fieldset className="plot-series">
      <legend>{t('Annotations')}</legend>
      {config.annotations.map((a, i) => (
        <div className="props" role="group" aria-label={t('Annotation {n}', { n: i + 1 })} key={i}>
          <Text label={t('Text')} value={a.text} onChange={(text) => change(i, { text })} />
          {(['x', 'y'] as const).map((axis) => (
            <label className="field" key={axis}>
              <span>{t('At {axis}', { axis })}</span>
              <input type="number" step="any" value={a[axis]} onChange={(e) => change(i, { [axis]: Number(e.target.value) || 0 })} />
            </label>
          ))}
          <IconButton icon="close" label={t('Remove annotation {n}', { n: i + 1 })} onClick={() => set({ annotations: config.annotations.filter((_, n) => n !== i) })} />
        </div>
      ))}
      <Button tone="quiet" onClick={() => set({ annotations: [...config.annotations, { x: 0, y: 0, text: t('Note') }] })}>{t('Add annotation')}</Button>
    </fieldset>
  );
}
