/**
 * Curve fitting and hypothesis tests. How the computation went, what it assumes, the sizes of the
 * effects and the number of observations come first; nothing is called significant or not.
 */
import type { ReactNode } from 'react';
import { msg, t } from '../i18n';
import { coded, warningText } from '../lib/messages';
import { show } from '../lib/values';
import type { Numeric } from '../model';
import type { FitSpec, TestResult, TestSpec } from '../platform/types';
import { Checks, Notice, Select, Text } from './shared';

export const num = (v: unknown) => {
  if (v === undefined || v === null) return '—';
  const raw = typeof v === 'object' ? (v as { $float?: string }).$float : v;
  return <span title={String(raw)}>{show(v as number)}</span>;
};

export function Assumptions({ list, codes }: { list: string[]; codes?: unknown }) {
  return (
    <section aria-label={t('Assumptions')}>
      <h3>{t('Assumptions')}</h3>
      <ul className="assumptions">{list.map((a, i) => <li key={a}>{coded((codes as string[] | undefined)?.[i], a)}</li>)}</ul>
    </section>
  );
}

export const Facts = ({ facts }: { facts: [string, ReactNode][] }) => <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

const number = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

export function Convergence({ value }: { value: Record<string, unknown> }) {
  const starts = value.startingValues;
  const listed = Array.isArray(starts) ? starts.map((v) => show(v as number)).join(', ')
    : Object.entries((starts ?? {}) as Record<string, number>).map(([k, v]) => `${k} = ${show(v)}`).join(', ');
  return (
    <section aria-label={t('Convergence')}>
      <h3>{t('Convergence')}</h3>
      <Facts facts={[
        [t('Converged'), value.converged ? t('Yes') : t('No')],
        [t('Function evaluations'), num(value.functionEvaluations)],
        [t('Relative offset'), num(value.relativeOffset)],
        [t('Optimality'), num(value.optimality)],
        [t('Starting values'), `${listed}${value.startingValuesSource ? ` (${coded(value.startingValuesSourceCode, String(value.startingValuesSource))})` : ''}`],
      ]}
      />
      {typeof value.message === 'string' && <p className="hint">{coded(value.messageCode, value.message).replaceAll('`', '')}</p>}
    </section>
  );
}

export interface FitForm { model: FitSpec['model']; x: string[]; y: string; expression: string; parameters: string }

/** "a=1, b=0.5[0;2]": a name, its start, and optionally bounds. */
export function parseParameters(text: string): NonNullable<FitSpec['parameters']> {
  return [...text.matchAll(/([A-Za-z_]\w*)\s*(?:=\s*([^,[\s]+))?\s*(?:\[([^;\]]*);([^\]]*)\])?/g)].map(([, name, start, min, max]) => ({
    name: name!,
    ...(number(start ?? '') !== undefined && { start: number(start!) }),
    ...(number(min ?? '') !== undefined && { min: number(min!) }),
    ...(number(max ?? '') !== undefined && { max: number(max!) }),
  }));
}

export const formatParameters = (list: FitSpec['parameters']) =>
  (list ?? []).map((p) => `${p.name}${p.start === undefined ? '' : `=${p.start}`}${p.min === undefined && p.max === undefined ? '' : `[${p.min ?? ''};${p.max ?? ''}]`}`).join(', ');

export function FitFields({ form, numeric, onChange }: { form: FitForm; numeric: string[]; onChange: (patch: Partial<FitForm>) => void }) {
  const options = numeric.map((n): [string, string] => [n, n]);
  return (
    <>
      <Select
        label={t('Model')} value={form.model} onChange={(v) => onChange({ model: v as FitForm['model'] })}
        options={[['exponential', t('Exponential')], ['power', t('Power law')], ['logarithmic', t('Logarithm')], ['custom', t('Own expression')]]}
      />
      <Select label={t('Response (y)')} value={form.y} options={options} onChange={(y) => onChange({ y })} />
      {form.model === 'custom'
        ? <Checks label={t('Predictors (x)')} all={numeric.filter((n) => n !== form.y)} chosen={form.x.filter((n) => n !== form.y)} onChange={(x) => onChange({ x })} />
        : <Select label={t('Predictor (x)')} value={form.x[0] ?? ''} options={options} onChange={(v) => onChange({ x: [v] })} />}
      {form.model === 'custom' && <Text label={t('Expression in the x column')} value={form.expression} onChange={(expression) => onChange({ expression })} />}
      <Text label={t('Parameters, like a=1, b=0.5[0;2]')} value={form.parameters} onChange={(parameters) => onChange({ parameters })} />
    </>
  );
}

type Kind = TestSpec['test'];
const TESTS: [Kind, string][] = [
  ['t_one_sample', msg('t test, one sample')], ['t_two_sample', msg('t test, two samples')], ['t_paired', msg('t test, paired')],
  ['anova_oneway', msg('One-way analysis of variance')], ['mann_whitney', msg('Mann–Whitney U')], ['wilcoxon', msg('Wilcoxon signed rank')],
  ['kruskal_wallis', msg('Kruskal–Wallis')], ['chi_square_goodness', msg('Chi-square, goodness of fit')],
  ['chi_square_independence', msg('Chi-square, independence')], ['normality', msg('Normality')],
];
const testName = (kind: Kind) => t(TESTS.find(([k]) => k === kind)![1] as never);

export interface TestForm {
  test: Kind; column: string; columns: string[]; group: string; layout: 'group' | 'columns'; mu: string;
  alternative: string; equalVariances: boolean; method: 'shapiro' | 'dagostino'; expected: string;
}

const samples = (k: Kind) => k === 't_two_sample' || k === 'anova_oneway' || k === 'mann_whitney' || k === 'kruskal_wallis';
const paired = (k: Kind) => k === 't_paired' || k === 'wilcoxon';

export function testSpec(f: TestForm, confidence: number): TestSpec | null {
  const k = f.test;
  const base = { test: k, confidence, ...((k.startsWith('t_') || k === 'mann_whitney' || k === 'wilcoxon') && { alternative: f.alternative }) };
  if (k === 'chi_square_independence' || paired(k)) return f.columns.length === 2 ? { ...base, columns: f.columns } : null;
  if (samples(k)) {
    const equal = k === 't_two_sample' ? { equalVariances: f.equalVariances } : {};
    if (f.layout === 'group') return f.column && f.group ? { ...base, ...equal, column: f.column, group: f.group } : null;
    return f.columns.length >= 2 ? { ...base, ...equal, columns: f.columns } : null;
  }
  if (!f.column) return null;
  return {
    ...base, column: f.column,
    ...(k === 't_one_sample' && { mu: number(f.mu) ?? 0 }),
    ...(k === 'normality' && { method: f.method }),
    ...(k === 'chi_square_goodness' && f.expected && { expected: f.expected }),
  };
}

export function TestFields({ form, numeric, all, onChange }: { form: TestForm; numeric: string[]; all: string[]; onChange: (patch: Partial<TestForm>) => void }) {
  const k = form.test;
  const options = (list: string[], empty = false): [string, string][] => [...(empty ? [['', t('Choose…')] as [string, string]] : []), ...list.map((n): [string, string] => [n, n])];
  return (
    <>
      <Select label={t('Test')} value={k} options={TESTS.map(([v]): [string, string] => [v, testName(v)])} onChange={(v) => onChange({ test: v as Kind, columns: [] })} />
      {samples(k) && <Select label={t('The samples are')} value={form.layout} options={[['group', t('Groups of one column')], ['columns', t('Separate columns')]]} onChange={(v) => onChange({ layout: v as TestForm['layout'], columns: [] })} />}
      {(k === 't_one_sample' || k === 'normality' || k === 'chi_square_goodness' || (samples(k) && form.layout === 'group')) && (
        <Select label={k === 'chi_square_goodness' ? t('Observed counts') : t('Values')} value={form.column} options={options(numeric)} onChange={(column) => onChange({ column })} />
      )}
      {samples(k) && form.layout === 'group' && <Select label={t('Group column')} value={form.group} options={options(all.filter((c) => c !== form.column), true)} onChange={(group) => onChange({ group })} />}
      {((samples(k) && form.layout === 'columns') || paired(k)) && <Checks label={paired(k) ? t('Two paired columns') : t('Columns')} all={numeric} chosen={form.columns} onChange={(columns) => onChange({ columns })} />}
      {k === 'chi_square_independence' && <Checks label={t('Two categorical columns')} all={all} chosen={form.columns} onChange={(columns) => onChange({ columns })} />}
      {k === 'chi_square_goodness' && <Select label={t('Expected counts (equal if not chosen)')} value={form.expected} options={[['', t('None')], ...options(numeric)]} onChange={(expected) => onChange({ expected })} />}
      {k === 't_one_sample' && <Text label={t('Compare the mean with')} value={form.mu} onChange={(mu) => onChange({ mu })} />}
      {k === 'normality' && <Select label={t('Method')} value={form.method} options={[['shapiro', 'Shapiro–Wilk'], ['dagostino', "D'Agostino–Pearson"]]} onChange={(v) => onChange({ method: v as TestForm['method'] })} />}
      {(k.startsWith('t_') || k === 'mann_whitney' || k === 'wilcoxon') && (
        <Select label={t('Alternative')} value={form.alternative} options={[['two-sided', t('Two-sided')], ['less', t('Less')], ['greater', t('Greater')]]} onChange={(alternative) => onChange({ alternative })} />
      )}
      {k === 't_two_sample' && <label className="check"><input type="checkbox" checked={form.equalVariances} onChange={(e) => onChange({ equalVariances: e.target.checked })} />{t('Assume equal variances (otherwise Welch)')}</label>}
    </>
  );
}

const counts = (n: unknown): string => Object.entries((n ?? {}) as Record<string, number>).map(([k, v]) => `${k === 'total' ? 'n' : k} = ${v}`).join(', ');

export function TestOutcome({ value }: { value: TestResult }) {
  const interval = value.confidenceInterval as { level: number; lower: Numeric; upper: Numeric } | undefined;
  const excluded = Object.entries((value.excluded ?? {}) as Record<string, [number, number][]>)
    .map(([k, ranges]) => `${k === 'rows' ? '' : `${k}: `}${ranges.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)).join(', ')}`).join('; ');
  const df = value.degreesOfFreedom;
  const groups = value.groups as { group?: string; name?: string; n: number; mean: number; std: number | null }[] | undefined;
  return (
    <>
      <section aria-label={t('Observations')}>
        <h3>{t('Observations')}</h3>
        <p><strong>{counts(value.n)}</strong></p>
        {excluded && <p className="hint">{t('Rows left out: {rows}', { rows: excluded })}</p>}
      </section>
      <Assumptions list={value.assumptions} codes={value.assumptionCodes} />
      {value.warnings.map((w) => <Notice key={w.code + w.message} tone="warning">{warningText(w)}</Notice>)}
      <section aria-label={t('Effect sizes')}>
        <h3>{t('Effect sizes')}</h3>
        <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Effect sizes')}>
          <table className="table">
            <thead><tr><th>{t('Measure')}</th><th>{t('Value')}</th><th>{t('Interval')}</th><th>{t('Method')}</th></tr></thead>
            <tbody>
              {value.effectSizes.map((e) => (
                <tr key={e.name}><th scope="row">{coded(e.code, e.name)}</th><td>{num(e.value)}</td><td>{e.lower === undefined ? '—' : <>{num(e.lower)} … {num(e.upper)}</>}</td><td>{typeof e.method === 'string' ? coded(e.methodCode, e.method) : ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {value.estimate !== undefined && (
        <p>{coded(value.estimateMeaningCode, String(value.estimateMeaning), value.estimateMeaningParams as object | undefined)}: {num(value.estimate)}{interval && <> ({interval.level * 100}%: {num(interval.lower)} … {num(interval.upper)})</>}</p>
      )}
      {groups && (
        <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Groups')}>
          <table className="table">
            <thead><tr><th>{t('Group')}</th><th>n</th><th>{t('Mean')}</th><th>{t('Std. deviation')}</th></tr></thead>
            <tbody>{groups.map((g) => <tr key={g.group ?? g.name}><th scope="row">{g.group ?? g.name}</th><td>{g.n}</td><td>{num(g.mean)}</td><td>{num(g.std)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <section aria-label={t('Test statistic')}>
        <h3>{t('Test statistic')}</h3>
        <Facts facts={[
          [value.statisticName, num(value.statistic)],
          ...(df === undefined ? [] : [[t('Degrees of freedom'), Array.isArray(df) ? <>{df.map((d, i) => <span key={i}>{i > 0 && ', '}{num(d)}</span>)}</> : num(df)] as [string, ReactNode]]),
          ['p', num(value.pValue)],
        ]}
        />
        {typeof value.method === 'string' && <p className="hint">{coded(value.methodCode, value.method)}</p>}
        <p className="hint">{t('p is how often data at least this extreme would occur if the null hypothesis and the assumptions held. It does not say how large or important an effect is.')}</p>
      </section>
    </>
  );
}
