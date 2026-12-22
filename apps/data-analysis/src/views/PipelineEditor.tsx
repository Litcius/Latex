/** Edits a pipeline file, runs it and shows what each step did. The input is never changed. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton } from '../../../../src/ui/controls';
import { confirmAction } from '../../../../src/state/ui';
import { t } from '../i18n';
import { OPERATIONS, type Field } from '../lib/steps';
import { validId } from '../lib/values';
import type { Column, Step, StepReport } from '../model';
import { toBackendError } from '../platform/backend';
import { explain, warningText } from '../lib/messages';
import { call, refresh, report, select, tracked, useApp } from '../state/app';
import { DataGrid, type GridTarget } from './DataGrid';
import { isDataset, isPipeline, NEW_PIPELINE } from './Explorer';
import { Checks, Notice, Select, Text } from './shared';
import { useDataset } from './useDataset';

const NEW = NEW_PIPELINE;
type Params = Record<string, unknown>;

/** Sets or, when empty, leaves out a parameter. */
function withParam(target: Params, key: string, value: unknown): Params {
  const next = { ...target };
  if (value === '' || value === undefined || value === false || (Array.isArray(value) && value.length === 0)) delete next[key];
  else next[key] = value;
  return next;
}

function Fields({ fields, value, columns, onChange }: { fields: Field[]; value: Params; columns: string[]; onChange: (v: Params) => void }) {
  return (
    <>
      {fields.map((field) => {
        const label = t(field.label);
        const current = value[field.key];
        const change = (v: unknown) => onChange(withParam(value, field.key, v));
        const required = !('optional' in field && field.optional);
        const set = (v: unknown) => (required ? onChange({ ...value, [field.key]: v }) : change(v));
        switch (field.kind) {
          case 'text': return <Text key={field.key} label={label} value={String(current ?? '')} onChange={set} />;
          case 'number': return <Text key={field.key} label={label} type="number" value={String(current ?? '')} onChange={(v) => change(v === '' ? '' : Number(v))} />;
          case 'column': return <Text key={field.key} label={label} value={String(current ?? '')} list="pipeline-columns" onChange={set} />;
          case 'check': return (
            <label key={field.key} className="check"><input type="checkbox" checked={current === true} onChange={(e) => change(e.target.checked)} />{label}</label>
          );
          case 'select': return (
            <Select key={field.key} label={label} value={String(current ?? '')} options={required ? field.options : [['', t('Default')], ...field.options.map((o): [string, string] => [o, o])]} onChange={set} />
          );
          case 'columns': {
            const chosen = (current ?? []) as string[];
            return <Checks key={field.key} label={label} all={[...new Set([...columns, ...chosen])]} chosen={chosen} onChange={set} />;
          }
          case 'numbers': return <Numbers key={field.key} label={label} value={current as number[] | undefined} onChange={change} />;
          case 'grid': {
            const grid = current as { start: number; stop: number; count: number } | undefined;
            return (
              <fieldset key={field.key} className="step-rows">
                <legend>{label}</legend>
                <label className="check"><input type="checkbox" checked={!!grid} onChange={(e) => change(e.target.checked ? { start: 0, stop: 1, count: 11 } : undefined)} />{t('Use a grid')}</label>
                {grid && (['start', 'stop', 'count'] as const).map((k) => (
                  <Text key={k} type="number" label={k === 'start' ? t('Start') : k === 'stop' ? t('End') : t('Count')} value={String(grid[k])} onChange={(v) => change({ ...grid, [k]: Number(v) })} />
                ))}
              </fieldset>
            );
          }
          case 'rows': {
            const rows = (current ?? []) as Params[];
            return (
              <fieldset key={field.key} className="step-rows">
                <legend>{label}</legend>
                {rows.map((row, i) => (
                  <div key={i} className="step-row">
                    <Fields fields={field.fields} value={row} columns={columns} onChange={(next) => onChange({ ...value, [field.key]: rows.map((r, j) => (j === i ? next : r)) })} />
                    <IconButton icon="close" label={t('Remove entry {n}', { n: i + 1 })} disabled={rows.length === 1} onClick={() => onChange({ ...value, [field.key]: rows.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                <Button onClick={() => onChange({ ...value, [field.key]: [...rows, Object.fromEntries(field.fields.filter((f) => !('optional' in f && f.optional)).map((f) => [f.key, f.kind === 'select' ? f.options[0] : '']))] })}>{t('Add entry')}</Button>
              </fieldset>
            );
          }
        }
      })}
    </>
  );
}

function Numbers({ label, value, onChange }: { label: string; value: number[] | undefined; onChange: (v: number[] | undefined) => void }) {
  const [text, setText] = useState(value?.join(', ') ?? '');
  return (
    <Text
      label={label} value={text}
      onChange={(v) => {
        setText(v);
        const numbers = v.split(',').map((s) => s.trim()).filter(Boolean).map(Number).filter(Number.isFinite);
        onChange(numbers.length ? numbers : undefined);
      }}
    />
  );
}

const ranges = (list: [number, number][]) => list.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`));

function Report({ step, onRow }: { step: StepReport; onRow: (row: number) => void }) {
  if (!step.enabled) return <p className="hint">{t('This step was disabled in the last run.')}</p>;
  const groups = [['removed', t('Removed'), step.removed], ['flagged', t('Flagged'), step.flagged], ['filled', t('Filled'), step.filled]] as const;
  return (
    <div className="step-report">
      <p><strong>{t('{rowsIn} rows in, {rowsOut} rows out', { rowsIn: step.rowsIn, rowsOut: step.rowsOut })}</strong></p>
      {groups.flatMap(([kind, title, sets]) => Object.entries(sets).map(([reason, set]) => (
        <p key={`${kind}-${reason}`} className="row-set">
          <span>{title}: {t('{count} rows ({reason})', { count: set.count, reason: reason.replaceAll('_', ' ') })}</span>
          {ranges(set.ranges).slice(0, 12).map((range, i) => (
            <button key={range} type="button" className="chip" aria-label={t('Show row {row} of the input', { row: range })} onClick={() => onRow(set.ranges[i]![0])}>{range}</button>
          ))}
          {(set.ranges.length > 12 || set.truncated) && <span className="hint">{t('and more')}</span>}
        </p>
      )))}
      {step.warnings.map((w, i) => <Notice key={i} tone="warning">{warningText(w)}</Notice>)}
    </div>
  );
}

export function PipelineEditor({ artifactId }: { artifactId: string }) {
  const isNew = artifactId === NEW;
  const artifacts = useApp((s) => s.status!.artifacts);
  const runs = useApp((s) => s.runs);
  const revision = useApp((s) => s.revision);
  const readOnly = useApp((s) => s.status!.readOnly);
  const datasets = artifacts.filter(isDataset);
  const lastRun = Object.entries(runs).find(([, r]) => r.pipelineId === artifactId);

  const [name, setName] = useState(isNew ? '' : artifactId);
  const [steps, setSteps] = useState<Step[]>([]);
  const [hash, setHash] = useState<string | undefined>();
  const [saved, setSaved] = useState('[]');
  const [datasetId, setDatasetId] = useState(lastRun?.[1].datasetId ?? datasets[0]?.artifactId ?? '');
  const [outputId, setOutputId] = useState(lastRun?.[0] ?? '');
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState('filter');
  const [problem, setProblem] = useState<{ message: string; step?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<GridTarget | null>(null);
  const keys = useRef<number[]>([]);
  const nextKey = useRef(0);
  const input = useDataset(datasetId || null);
  const output = runs[outputId]?.pipelineId === artifactId ? outputId : null;
  const after = useDataset(output);
  const run = output ? runs[output] : undefined;
  const dirty = JSON.stringify(steps) !== saved;

  useEffect(() => {
    useApp.setState({ unsaved: dirty });
  }, [dirty]);
  useEffect(() => () => useApp.setState({ unsaved: false }), []);
  useEffect(() => {
    window.litciusHasUnsaved = () => useApp.getState().unsaved;
  }, []);

  const load = useMemo(() => async () => {
    if (isNew) return;
    try {
      const found = await call('analysisPipelineGet', { artifactId });
      keys.current = found.pipeline.steps.map(() => ++nextKey.current);
      setSteps(found.pipeline.steps);
      setSaved(JSON.stringify(found.pipeline.steps));
      setHash(found.hash);
    } catch (e) {
      setProblem({ message: explain(e) });
    }
  }, [artifactId, isNew]);
  useEffect(() => {
    void load();
  }, [load]);

  // Columns the steps can name: those of the input and the ones earlier steps add.
  const columns = [...new Set([
    ...(input.info?.columns.map((c: Column) => c.name) ?? []),
    ...steps.flatMap((s) => [s.name, s.as, s.flagColumn].filter((x): x is string => typeof x === 'string')),
  ])];

  const change = (next: Step[], order: number[] = keys.current) => {
    keys.current = order;
    setSteps(next);
    setProblem(null);
  };
  const move = (i: number, by: number) => {
    const next = [...steps];
    const order = [...keys.current];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    [order[i], order[i + by]] = [order[i + by]!, order[i]!];
    change(next, order);
  };

  const fail = (label: string, e: unknown) => {
    const detail = toBackendError(e).detail as { step?: number } | undefined;
    setProblem({ message: explain(e), step: detail?.step });
    report(label, e);
  };

  const save = async (): Promise<boolean> => {
    if (!validId(name) || (isNew && artifacts.some((a) => a.artifactId === name))) {
      setProblem({ message: t('Give the pipeline a new name of lower-case letters, digits, dot, hyphen or underscore.') });
      return false;
    }
    const label = t('Save pipeline {name}', { name });
    try {
      const done = await tracked(label, 'analysisPipelineSave', { artifactId: name, pipeline: { schemaVersion: '1.0', steps }, ...(hash && { baseHash: hash }) });
      setHash(done.hash);
      setSaved(JSON.stringify(steps));
      setProblem(null);
      useApp.setState({ unsaved: false });
      await refresh();
      if (isNew) await select(name);
      return true;
    } catch (e) {
      fail(label, e);
      if (toBackendError(e).code === 'conflict' && hash
        && await confirmAction(t('The pipeline file changed'), t('It was changed outside since it was read. Load the changed file and discard your edits?'), t('Load the file'), true)) {
        setProblem(null);
        await load();
      }
      return false;
    }
  };

  const merges = steps.filter((s) => s.op === 'merge' && s.enabled !== false).map((s) => String(s.input ?? ''));
  const outputProblem = !outputId ? null : !validId(outputId) ? t('Use lower-case letters, digits, dot, hyphen or underscore.')
    : artifacts.some((a) => a.artifactId === outputId && a.type !== 'processedDataset') ? t('This name is already used.') : null;

  const execute = async (overwrite = false) => {
    setBusy(true);
    const label = t('Run pipeline {name}', { name: artifactId });
    try {
      const done = await tracked(label, 'analysisRunPipeline', {
        datasetId, pipelineId: artifactId, outputId, overwrite,
        ...(merges.length && { inputs: Object.fromEntries(merges.map((m) => [m, inputs[m] ?? ''])) }),
      });
      useApp.setState((s) => ({ runs: { ...s.runs, [outputId]: { pipelineId: artifactId, datasetId, steps: done.result.steps, rows: done.result.rows } } }));
      setProblem(null);
      await refresh();
    } catch (e) {
      await refresh();
      fail(label, e);
      if (!overwrite && toBackendError(e).code === 'conflict'
        && await confirmAction(t('The output was edited'), t('{error} Replace it with the computed result?', { error: explain(e) }), t('Replace'), true)) {
        await execute(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pipeline">
      <datalist id="pipeline-columns">{columns.map((c) => <option key={c} value={c} />)}</datalist>
      <div className="pipeline-steps">
        <div className="view-head">
          <h2>{isNew ? t('New pipeline') : t('Pipeline {name}', { name: artifactId })}</h2>
          {dirty && <span className="hint">{t('Unsaved changes')}</span>}
        </div>
        {isNew && <Text label={t('Name of the pipeline (identifier)')} value={name} onChange={setName} />}
        {problem && <Notice tone="error">{problem.step !== undefined ? t('Step {n}: {error}', { n: problem.step + 1, error: problem.message }) : problem.message}</Notice>}
        {steps.length === 0 && <p className="hint">{t('No steps yet. Each step is recorded and applied to a copy; the data it reads stays as it is.')}</p>}
        <ol className="steps">
          {steps.map((step, i) => {
            const operation = OPERATIONS[step.op];
            const title = operation ? t(operation.label) : step.op;
            const enabled = step.enabled !== false;
            const last = run?.steps[i];
            return (
              <li key={keys.current[i]} className={`step${enabled ? '' : ' is-disabled'}${problem?.step === i ? ' is-problem' : ''}`} aria-label={t('Step {n}: {name}', { n: i + 1, name: title })}>
                <div className="step-head">
                  <strong>{i + 1}. {title}</strong>
                  <label className="check">
                    <input type="checkbox" checked={enabled} onChange={(e) => change(steps.map((s, j) => (j === i ? withoutTrue(s, e.target.checked) : s)))} />
                    {t('Enabled')}
                  </label>
                  <IconButton icon="chevronUp" label={t('Move step {n} up', { n: i + 1 })} disabled={i === 0} onClick={() => move(i, -1)} />
                  <IconButton icon="chevronDown" label={t('Move step {n} down', { n: i + 1 })} disabled={i === steps.length - 1} onClick={() => move(i, 1)} />
                  <IconButton icon="close" label={t('Delete step {n}', { n: i + 1 })} onClick={() => change(steps.filter((_, j) => j !== i), keys.current.filter((_, j) => j !== i))} />
                </div>
                {operation && (
                  <div className="step-fields">
                    <Fields fields={operation.fields} value={step} columns={columns} onChange={(next) => change(steps.map((s, j) => (j === i ? next as Step : s)))} />
                    {step.op === 'merge' && (
                      <Select
                        label={t('Dataset for input {name}', { name: String(step.input) })} value={inputs[String(step.input)] ?? ''}
                        options={[['', t('Choose…')], ...datasets.map((d): [string, string] => [d.artifactId, d.artifactId])]}
                        onChange={(v) => setInputs((all) => ({ ...all, [String(step.input)]: v }))}
                      />
                    )}
                  </div>
                )}
                {last && last.op === step.op && <Report step={last} onRow={(row) => setTarget((old) => ({ row, seq: (old?.seq ?? 0) + 1 }))} />}
              </li>
            );
          })}
        </ol>
        <div className="field-row">
          <Select label={t('Operation')} value={adding} options={Object.entries(OPERATIONS).map(([v, o]): [string, string] => [v, t(o.label)])} onChange={setAdding} />
          <Button icon="filePlus" onClick={() => change([...steps, OPERATIONS[adding]!.start()], [...keys.current, ++nextKey.current])}>{t('Add step')}</Button>
        </div>
        <div className="row-actions">
          <Button tone="primary" disabled={readOnly || (!dirty && !isNew)} onClick={() => void save()}>{t('Save pipeline')}</Button>
        </div>
      </div>
      <div className="pipeline-data">
        <fieldset className="run-box">
          <legend>{t('Run')}</legend>
          <Select label={t('Input dataset')} value={datasetId} options={datasets.map((d): [string, string] => [d.artifactId, d.artifactId])} onChange={setDatasetId} />
          <Text label={t('Name of the processed dataset')} value={outputId} onChange={setOutputId} error={outputProblem} />
          <Button tone="primary" icon="play" disabled={readOnly || busy || isNew || dirty || !datasetId || !outputId || !!outputProblem || merges.some((m) => !inputs[m])} onClick={() => void execute()}>{t('Run pipeline')}</Button>
          {(dirty || isNew) && <p className="hint">{t('Save the pipeline before running it.')}</p>}
        </fieldset>
        <div className="compare">
          <section aria-label={t('Before')}>
            <h3>{t('Before')}: {datasetId || '—'}</h3>
            {input.error && <Notice tone="error">{input.error}</Notice>}
            {input.info && <DataGrid artifactId={datasetId} columns={input.info.columns} total={input.info.rows} revision={revision} label={t('Input data')} target={target} />}
          </section>
          <section aria-label={t('After')}>
            <h3>{t('After')}: {output ?? '—'}</h3>
            {after.error && <Notice tone="error">{after.error}</Notice>}
            {output && after.info ? <DataGrid artifactId={output} columns={after.info.columns} total={after.info.rows} revision={revision} label={t('Processed data')} />
              : <p className="empty">{t('Run the pipeline to compare. The result of each step is shown beside it.')}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}

/** `enabled` is only written when a step is switched off. */
function withoutTrue(step: Step, enabled: boolean): Step {
  const { enabled: _old, ...rest } = step;
  return enabled ? rest as Step : { ...rest, enabled: false } as Step;
}

export const isPipelineId = (id: string) => id === NEW || useApp.getState().status?.artifacts.some((a) => a.artifactId === id && isPipeline(a));
