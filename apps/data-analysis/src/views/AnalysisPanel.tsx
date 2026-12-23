/** Description, correlation and regression. Nothing is written until the user publishes. */
import { useEffect, useState } from 'react';
import { Button, TabList } from '../../../../src/ui/controls';
import { t } from '../i18n';
import type { Column, Correlation, Describe, Regression, RegressionSpec } from '../model';
import type { FitSpec, TableContent, TestResult, TestSpec } from '../platform/types';
import { toBackendError } from '../platform/backend';
import { coded, explain, warningText } from '../lib/messages';
import { report, tracked, useApp, type Reopen } from '../state/app';
import { Assumptions, Convergence, Facts, FitFields, formatParameters, num, parseParameters, TestFields, TestOutcome, testSpec, type FitForm, type TestForm } from './Inference';
import { PublishDialog, type Model } from './PublishDialog';
import { TableDialog } from './TableDialog';
import { ResidualPlot } from './ResidualPlot';
import { Checks, Notice, Select, Text } from './shared';

type Method = 'describe' | 'correlation' | 'regression' | 'fit' | 'test';
type Outcome =
  | { kind: 'describe'; value: Describe }
  | { kind: 'correlation'; value: Correlation }
  | { kind: 'regression'; value: Regression; spec: RegressionSpec }
  | { kind: 'fit'; value: Regression & { convergence: Record<string, unknown> }; spec: FitSpec }
  | { kind: 'test'; value: TestResult; spec: TestSpec };

function DescribeResult({ value }: { value: Describe }) {
  return (
    <>
      <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Summary')}>
        <table className="table">
          <thead>
            <tr><th>{t('Column')}</th><th>n</th><th>{t('missing')}</th><th>{t('Mean')}</th><th>{t('Median')}</th><th>{t('Std. deviation')}</th><th>{t('Std. error')}</th><th>{t('Interval of the mean')}</th><th>{t('Minimum')}</th><th>{t('Maximum')}</th></tr>
          </thead>
          <tbody>
            {value.columns.map((c) => (
              <tr key={c.column}>
                <th scope="row" className="mono">{c.column}{c.unit ? ` [${c.unit}]` : ''}</th>
                <td>{c.n}</td><td>{c.missing}</td><td>{num(c.mean)}</td><td>{num(c.median)}</td><td>{num(c.std)}</td><td>{num(c.standardError)}</td>
                <td>{c.meanConfidenceInterval ? <>{num(c.meanConfidenceInterval.lower)} … {num(c.meanConfidenceInterval.upper)} ({c.meanConfidenceInterval.level * 100}%)</> : '—'}</td>
                <td>{num(c.min)}</td><td>{num(c.max)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {value.columns.flatMap((c) => c.warnings.map((w, i) => <Notice key={c.column + warningText(w)} tone="warning">{c.column}: {warningText(w, (c as { warningCodes?: string[] }).warningCodes?.[i])}</Notice>))}
      <Assumptions list={value.assumptions} codes={(value as { assumptionCodes?: string[] }).assumptionCodes} />
    </>
  );
}

function CorrelationResult({ value }: { value: Correlation }) {
  return (
    <>
      <p><strong>n = {value.n}</strong> {value.excludedRows.length > 0 && <span className="hint">{t('Rows with a missing value in any chosen column are left out.')}</span>}</p>
      <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Correlation')}>
        <table className="table">
          <thead><tr><th />{value.columns.map((c) => <th key={c} className="mono">{c}</th>)}</tr></thead>
          <tbody>{value.columns.map((c, i) => <tr key={c}><th scope="row" className="mono">{c}</th>{value.matrix[i]!.map((v, j) => <td key={j}>{num(v)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <Assumptions list={value.assumptions} codes={(value as { assumptionCodes?: string[] }).assumptionCodes} />
    </>
  );
}

function RegressionResult({ value }: { value: Regression }) {
  const excluded = value.excludedRows.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)).join(', ');
  const facts: [string, React.ReactNode][] = [
    ['n', value.n],
    [t('Degrees of freedom'), value.degreesOfFreedom],
    ['R²', value.rSquared === undefined ? '—' : num(value.rSquared)],
    [t('Adjusted R²'), num(value.adjustedRSquared)],
    [t('Residual std. deviation'), num(value.residualStandardDeviation)],
    [t('Residual sum of squares'), num(value.residualSumOfSquares)],
    ...(value.reducedChiSquared === undefined ? [] : [[t('Reduced chi-squared'), num(value.reducedChiSquared)] as [string, React.ReactNode]]),
    [t('Condition number'), num(value.conditionNumber)],
    [t('Weights'), coded(value.weights.meaningCode, String(value.weights.meaning ?? value.weights.kind))],
  ];
  return (
    <>
      <Facts facts={facts} />
      {excluded && <p className="hint">{t('Rows left out: {rows}', { rows: excluded })}</p>}
      {value.warnings.map((w) => <Notice key={w.code + w.message} tone="warning">{warningText(w)}</Notice>)}
      <Assumptions list={value.assumptions} codes={(value as { assumptionCodes?: string[] }).assumptionCodes} />
      <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Coefficients')}>
        <table className="table">
          <thead><tr><th>{t('Term')}</th><th>{t('Estimate')}</th><th>{t('Std. error')}</th><th>{t('{level}% interval', { level: value.confidence.level * 100 })}</th><th>{t('Statistic')}</th><th>p</th><th>{t('Unit')}</th></tr></thead>
          <tbody>
            {value.coefficients.map((c) => (
              <tr key={c.term}>
                <th scope="row" className="mono">{c.term}</th>
                <td>{num(c.estimate)}</td><td>{num(c.standardError)}</td><td>{num(c.lower)} … {num(c.upper)}</td><td>{num(c.statistic)}</td><td>{num(c.pValue)}</td><td>{c.unit ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">{coded((value.confidence as { methodCode?: string }).methodCode, value.confidence.method, value.confidence)}</p>
      {value.residuals && <ResidualPlot residuals={value.residuals} response={value.y} />}
    </>
  );
}

function tableOf(outcome: Outcome): TableContent {
  if (outcome.kind === 'describe') return { kind: 'describe', columns: outcome.value.columns.map((c) => c.column) };
  if (outcome.kind === 'correlation') return { kind: 'correlation', columns: outcome.value.columns };
  return { kind: outcome.kind, ...outcome.spec } as TableContent;
}

/** The form as it was when a published result was made. */
function formOf(reopen: Reopen | null | undefined) {
  const job = reopen?.job;
  if (!job || job.kind === 'pipeline' || job.kind === 'figure') return null;
  const content = job.kind === 'table' ? job.content : ({ kind: job.kind, ...job.parameters } as TableContent);
  return content.kind === 'rows' ? null : content;
}

export function AnalysisPanel({ datasetId, columns, reopen }: { datasetId: string; columns: Column[]; reopen?: Reopen | null }) {
  const readOnly = useApp((s) => s.status!.readOnly);
  const numeric = columns.filter((c) => c.type === 'number' || c.type === 'integer').map((c) => c.name);
  // A reopened result fills the settings it was recorded with; the rest stays at the defaults.
  const [was] = useState(() => formOf(reopen));
  const model0 = was?.kind === 'regression' ? was : null;
  const fit0 = was?.kind === 'fit' ? was : null;
  const test0 = was?.kind === 'test' ? was : null;
  const weights0 = (model0 ?? fit0)?.weights;
  const [method, setMethod] = useState<Method>(was?.kind ?? 'describe');
  const [chosen, setChosen] = useState<string[]>((was?.kind === 'describe' || was?.kind === 'correlation' ? was.columns : undefined) ?? numeric.slice(0, 2));
  const [correlation, setCorrelation] = useState<'pearson' | 'spearman'>((was?.kind === 'correlation' && was.method) || 'pearson');
  const [model, setModel] = useState<RegressionSpec['model']>(model0?.model ?? 'linear');
  const [x, setX] = useState<string[]>(model0 ? [model0.x].flat() : numeric.slice(0, 1));
  const [y, setY] = useState(model0?.y ?? numeric[1] ?? numeric[0] ?? '');
  const [degree, setDegree] = useState(String(model0?.degree ?? 2));
  const [intercept, setIntercept] = useState(model0?.intercept ?? true);
  const [weighting, setWeighting] = useState(!weights0 ? 'none' : weights0.kind === 'weight' ? 'weight' : weights0.fromUncertainty ? 'uncertainty' : weights0.constant !== undefined ? 'constant' : 'column');
  const [weightColumn, setWeightColumn] = useState(weights0?.column ?? '');
  const [constant, setConstant] = useState(String(weights0?.constant ?? ''));
  const [sigma, setSigma] = useState<'absolute' | 'relative'>((weights0 && 'sigma' in weights0 && weights0.sigma) || 'absolute');
  const [missing, setMissing] = useState<'error' | 'exclude'>((model0 ?? fit0)?.missing ?? 'error');
  const [confidence, setConfidence] = useState(String((was && 'confidence' in was && was.confidence) || 0.95));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState<'values' | 'table' | null>(null);
  const [fitForm, setFitForm] = useState<FitForm>(() => ({
    model: fit0?.model ?? 'exponential', x: fit0 ? [fit0.x].flat() : numeric.slice(0, 1), y: fit0?.y ?? numeric[1] ?? numeric[0] ?? '',
    expression: fit0?.expression ?? '', parameters: formatParameters(fit0?.parameters),
  }));
  const [testForm, setTestForm] = useState<TestForm>(() => ({
    test: test0?.test ?? 't_one_sample', column: test0?.column ?? numeric[0] ?? '', columns: test0?.columns ?? [], group: test0?.group ?? '',
    layout: test0?.columns && !test0.group ? 'columns' : 'group', mu: String(test0?.mu ?? 0), alternative: test0?.alternative ?? 'two-sided',
    equalVariances: test0?.equalVariances ?? false, method: test0?.method ?? 'shapiro', expected: test0?.expected ?? '',
  }));

  const predictors = model === 'multiple' ? x : x.slice(0, 1);
  const weights: RegressionSpec['weights'] = weighting === 'column' ? { kind: 'sigma', sigma, column: weightColumn || numeric[0] }
    : weighting === 'constant' ? { kind: 'sigma', sigma, constant }
      : weighting === 'uncertainty' ? { kind: 'sigma', sigma, fromUncertainty: true }
        : weighting === 'weight' ? { kind: 'weight', column: weightColumn || numeric[0] } : undefined;
  const spec: RegressionSpec = {
    model, y, x: predictors, intercept, missing, confidence: Number(confidence),
    ...(model === 'polynomial' && { degree: Number(degree) }), ...(weights && { weights }),
  };
  const fitX = fitForm.model === 'custom' ? fitForm.x.filter((n) => n !== fitForm.y) : fitForm.x.slice(0, 1);
  const fit: FitSpec = {
    model: fitForm.model, y: fitForm.y, x: fitX, missing, confidence: Number(confidence), ...(weights && { weights }), ...(fit0?.maxEvaluations && { maxEvaluations: fit0.maxEvaluations }),
    ...(fitForm.model === 'custom' && { expression: fitForm.expression }),
    ...(parseParameters(fitForm.parameters).length > 0 && { parameters: parseParameters(fitForm.parameters) }),
  };
  const test = testSpec(testForm, Number(confidence));
  const ready = method === 'describe' ? chosen.length > 0 : method === 'correlation' ? chosen.length > 1
    : method === 'fit' ? !!fit.y && fitX.length > 0 && (fit.model !== 'custom' || !!fit.expression) : method === 'test' ? !!test : !!y && predictors.length > 0;
  // A result shown is of the settings it was computed with; changing them removes it.
  const settings = JSON.stringify([method, chosen, correlation, spec, fit, test]);
  const [computed, setComputed] = useState('');
  const shown = outcome && computed === settings ? outcome : null;

  const compute = async () => {
    setBusy(true);
    setProblem(null);
    setOutcome(null);
    const label = { describe: t('Describe'), correlation: t('Correlation'), regression: t('Regression'), fit: t('Curve fit'), test: t('Test') }[method];
    try {
      if (method === 'describe') setOutcome({ kind: method, value: await tracked(label, 'analysisDescribe', { datasetId, columns: chosen, confidence: Number(confidence) }) });
      else if (method === 'correlation') setOutcome({ kind: method, value: await tracked(label, 'analysisCorrelation', { datasetId, columns: chosen, method: correlation }) });
      else if (method === 'fit') setOutcome({ kind: method, spec: fit, value: await tracked(label, 'analysisFit', { datasetId, fit, residuals: true }) });
      else if (method === 'test') setOutcome({ kind: method, spec: test!, value: await tracked(label, 'analysisTest', { datasetId, test: test! }) });
      else setOutcome({ kind: method, spec, value: await tracked(label, 'analysisRegression', { datasetId, regression: spec, residuals: true }) });
      setComputed(settings);
    } catch (e) {
      const last = (toBackendError(e).detail as { convergence?: { lastValues?: unknown } } | undefined)?.convergence?.lastValues;
      setProblem(last ? `${explain(e)} ${t('Last values: {values}', { values: JSON.stringify(last) })}` : explain(e));
      report(label, e);
    } finally {
      setBusy(false);
    }
  };

  // A reopened result is computed at once, so that it can be published again.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with the settings it was opened with
  useEffect(() => { if (was) void compute(); }, []);

  // What was published before is offered again, as long as the same method is shown.
  const job = reopen?.job;
  const published = job && (job.kind === 'regression' || job.kind === 'fit' || job.kind === 'test') && job.kind === method
    ? { outputId: job.outputId, values: job.values, stem: reopen.stem } : undefined;
  const publishedTable = job?.kind === 'table' && job.content.kind === method ? job : undefined;

  const columnOptions = numeric.map((n): [string, string] => [n, n]);
  return (
    <div className="analysis">
      <div className="analysis-form">
        <TabList<Method>
          className="segmented" label={t('Method')} active={method} onSelect={setMethod}
          tabs={[{ id: 'describe', label: t('Describe') }, { id: 'correlation', label: t('Correlation') }, { id: 'regression', label: t('Regression') }, { id: 'fit', label: t('Curve fit') }, { id: 'test', label: t('Test') }]}
        />
        <div role="tabpanel" id={`panel-${method}`} aria-labelledby={`tab-${method}`} className="stack">
          {numeric.length === 0 && <Notice tone="warning">{t('This dataset has no numeric column.')}</Notice>}
          {(method === 'describe' || method === 'correlation') && <Checks label={t('Columns')} all={numeric} chosen={chosen} onChange={setChosen} />}
          {method === 'correlation' && <Select label={t('Coefficient')} value={correlation} options={[['pearson', 'Pearson'], ['spearman', 'Spearman']]} onChange={(v) => setCorrelation(v as typeof correlation)} />}
          {method === 'regression' && (
            <>
              <Select label={t('Model')} value={model} options={[['linear', t('Straight line')], ['multiple', t('Several predictors')], ['polynomial', t('Polynomial')]]} onChange={(v) => setModel(v as RegressionSpec['model'])} />
              <Select label={t('Response (y)')} value={y} options={columnOptions} onChange={setY} />
              {model === 'multiple' ? <Checks label={t('Predictors (x)')} all={numeric.filter((n) => n !== y)} chosen={x.filter((n) => n !== y)} onChange={setX} />
                : <Select label={t('Predictor (x)')} value={x[0] ?? ''} options={columnOptions} onChange={(v) => setX([v])} />}
              {model === 'polynomial' && <Text label={t('Degree')} type="number" value={degree} onChange={setDegree} />}
              <label className="check"><input type="checkbox" checked={intercept} onChange={(e) => setIntercept(e.target.checked)} />{t('Include an intercept')}</label>
            </>
          )}
          {method === 'fit' && <FitFields form={fitForm} numeric={numeric} onChange={(patch) => setFitForm((f) => ({ ...f, ...patch }))} />}
          {method === 'test' && <TestFields form={testForm} numeric={numeric} all={columns.map((c) => c.name)} onChange={(patch) => setTestForm((f) => ({ ...f, ...patch }))} />}
          {(method === 'regression' || method === 'fit') && (
            <>
              <Select
                label={t('Weights')} value={weighting} onChange={setWeighting}
                options={[['none', t('None')], ['column', t('Standard deviation from a column')], ['constant', t('One standard deviation for all rows')], ['uncertainty', t('Uncertainty recorded for y')], ['weight', t('Relative weight from a column')]]}
              />
              {(weighting === 'column' || weighting === 'weight') && <Select label={t('Weight column')} value={weightColumn || numeric[0] || ''} options={columnOptions} onChange={setWeightColumn} />}
              {weighting === 'constant' && <Text label={t('Standard deviation')} value={constant} onChange={setConstant} />}
              {['column', 'constant', 'uncertainty'].includes(weighting) && (
                <Select label={t('The standard deviations are')} value={sigma} options={[['absolute', t('Absolute')], ['relative', t('Relative')]]} onChange={(v) => setSigma(v as typeof sigma)} />
              )}
              <Select label={t('Rows with missing values')} value={missing} options={[['error', t('Stop')], ['exclude', t('Leave out and list them')]]} onChange={(v) => setMissing(v as typeof missing)} />
            </>
          )}
          {method !== 'correlation' && <Select label={t('Confidence level')} value={confidence} options={['0.9', '0.95', '0.99']} onChange={setConfidence} />}
          <Button tone="primary" icon="play" disabled={!ready || busy} onClick={() => void compute()}>{t('Compute')}</Button>
        </div>
      </div>
      <section className="analysis-result" aria-label={t('Result')} tabIndex={0}>
        {problem && <Notice tone="error">{problem}</Notice>}
        {!shown && !problem && <p className="empty">{t('Choose what to compute. Nothing is written until you publish.')}</p>}
        {shown && (
          <div className="view-head">
            <h2>{shown.kind === 'regression' || shown.kind === 'fit' ? `${shown.value.y} ~ ${shown.value.x.join(' + ')}` : t('Result')}</h2>
            {(shown.kind === 'regression' || shown.kind === 'fit' || shown.kind === 'test') && <Button tone="primary" icon="upload" disabled={readOnly} onClick={() => setPublishing('values')}>{t('Publish…')}</Button>}
            <Button icon="checklist" disabled={readOnly} onClick={() => setPublishing('table')}>{t('Publish as table…')}</Button>
          </div>
        )}
        {shown?.kind === 'describe' && <DescribeResult value={shown.value} />}
        {shown?.kind === 'correlation' && <CorrelationResult value={shown.value} />}
        {shown?.kind === 'regression' && <RegressionResult value={shown.value} />}
        {shown?.kind === 'fit' && (
          <>
            <Convergence value={shown.value.convergence} />
            <RegressionResult value={shown.value} />
          </>
        )}
        {shown?.kind === 'test' && <TestOutcome value={shown.value} />}
        {publishing === 'values' && shown && (shown.kind === 'regression' || shown.kind === 'fit' || shown.kind === 'test') && (
          <PublishDialog
            datasetId={datasetId} quantities={shown.value.quantities} initial={published} onClose={() => setPublishing(null)}
            model={{ [shown.kind]: shown.spec } as unknown as Model}
          />
        )}
        {publishing === 'table' && shown && <TableDialog datasetId={datasetId} initial={publishedTable} content={{ ...publishedTable?.content, ...tableOf(shown) } as TableContent} onClose={() => setPublishing(null)} />}
      </section>
    </div>
  );
}
