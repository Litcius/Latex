/** Chooses numbers and their LaTeX names, shows the files exactly as they would be written, then writes them. */
import { useEffect, useState } from 'react';
import { Button } from '../../../../src/ui/controls';
import { Dialog } from '../../../../src/ui/Dialog';
import { confirmAction } from '../../../../src/state/ui';
import { msg, t } from '../i18n';
import { idFrom, macroProblem, proposeMacro, show, validId } from '../lib/values';
import type { ValueSpec } from '../model';
import { toBackendError } from '../platform/backend';
import { explain } from '../lib/messages';
import type { FitSpec, OpResult, RegressionSpec, TestSpec } from '../platform/types';
import { call, refresh, report, select, tracked, useApp } from '../state/app';
import { Notice, Text } from './shared';

const PROBLEMS = {
  letters: msg('A macro name has only the letters A to Z, without digits or spaces.'),
  end: msg('A macro name cannot start with “end”.'),
  duplicate: msg('Two values have the same macro name.'),
};

interface Choice { on: boolean; name: string; digits: string; uncertaintyDigits: string; description: string }

export type Model = { regression: RegressionSpec } | { fit: FitSpec } | { test: TestSpec };
export interface Quantity { key: string; value: number; uncertainty?: number; unit?: string }

export interface Published { outputId: string; values: ValueSpec[]; stem?: string }

export function PublishDialog({ datasetId, model, quantities, initial, onClose }: {
  datasetId: string; model: Model; quantities: Quantity[]; initial?: Published; onClose: () => void;
}) {
  const artifacts = useApp((s) => s.status!.artifacts);
  const [outputId, setOutputId] = useState(() => initial?.outputId ?? idFrom(`${datasetId}-${'test' in model ? 'test' : 'fit'}`));
  const [stem, setStem] = useState(initial?.stem && initial.stem !== initial.outputId ? initial.stem : '');
  const [choices, setChoices] = useState<Record<string, Choice>>(() => Object.fromEntries(quantities.map((q) => {
    const was = initial?.values.find((v) => v.quantity === q.key);
    const fresh = { on: false, name: proposeMacro(q.key, datasetId), digits: q.key === 'n' || q.key === 'degreesOfFreedom' ? '' : '4', uncertaintyDigits: q.uncertainty === undefined ? '' : '2', description: '' };
    return [q.key, was ? { on: true, name: was.name, digits: String(was.digits ?? ''), uncertaintyDigits: String(was.uncertaintyDigits ?? ''), description: was.description ?? '' } : fresh];
  })));
  const [preview, setPreview] = useState<OpResult<'analysisPublishPreview'>['files'] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const chosen = quantities.filter((q) => choices[q.key]!.on);
  const names = chosen.map((q) => choices[q.key]!.name);
  const values: ValueSpec[] = chosen.map((q) => {
    const c = choices[q.key]!;
    return {
      quantity: q.key, name: c.name, ...(c.digits && { digits: Number(c.digits) }),
      ...(c.uncertaintyDigits && { uncertaintyDigits: Number(c.uncertaintyDigits) }), ...(c.description && { description: c.description }),
    };
  });
  const invalid = !validId(outputId) || (stem !== '' && !validId(stem)) || names.some((n) => macroProblem(n, names));
  const args = { datasetId, outputId, ...model, ...(values.length && { values }), ...(stem && { stem }) };
  const key = JSON.stringify(args);

  // The preview is the backend's own rendering of what publishing would write.
  useEffect(() => {
    setPreview(null);
    setProblem(null);
    if (invalid) return;
    let live = true;
    const timer = setTimeout(() => {
      call('analysisPublishPreview', JSON.parse(key) as typeof args).then(
        (r) => live && setPreview(r.files),
        (e: unknown) => live && setProblem(explain(e)),
      );
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key, invalid]);

  const publish = async (overwrite = false) => {
    setBusy(true);
    const label = t('Publish {name}', { name: outputId });
    try {
      const done = await tracked(label, 'analysisPublish', { ...args, overwrite });
      await refresh();
      await select(done.artifacts.find((a) => a.artifactId.endsWith('-values'))?.artifactId ?? done.artifacts[0]?.artifactId ?? null);
      onClose();
    } catch (e) {
      report(label, e);
      await refresh();
      setProblem(t('{error} Earlier published files were kept as they were.', { error: explain(e) }));
      setBusy(false);
      if (!overwrite && toBackendError(e).code === 'conflict'
        && await confirmAction(t('The output was edited'), t('{error} Replace it with the computed result?', { error: explain(e) }), t('Replace'), true)) {
        await publish(true);
      }
    }
  };

  const replaces = preview?.some((f) => f.exists);
  return (
    <Dialog
      name="analysis-publish"
      size="large" title={t('Publish results')} onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button tone="primary" disabled={!preview || busy || invalid || artifacts === undefined} onClick={() => void publish()}>{t('Publish')}</Button>
        </>
      )}
    >
      <div className="field-row">
        <Text label={t('Name of the result (identifier)')} value={outputId} onChange={setOutputId} error={validId(outputId) ? null : t('Use lower-case letters, digits, dot, hyphen or underscore.')} />
        <Text label={t('File name of values and macros (optional)')} value={stem} onChange={setStem} error={!stem || validId(stem) ? null : t('Use lower-case letters, digits, dot, hyphen or underscore.')} />
      </div>
      <p className="hint">{t('The result is always saved. Tick the numbers your manuscript should be able to cite and name their macros.')}</p>
      <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Values to publish')}>
        <table className="table">
          <thead><tr><th>{t('Quantity')}</th><th>{t('Value')}</th><th>{t('Macro name')}</th><th>{t('Significant digits')}</th><th>{t('Uncertainty digits')}</th><th>{t('Description')}</th></tr></thead>
          <tbody>
            {quantities.map((q) => {
              const c = choices[q.key]!;
              const edit = (patch: Partial<Choice>) => setChoices((all) => ({ ...all, [q.key]: { ...c, ...patch } }));
              const wrong = c.on ? macroProblem(c.name, names) : null;
              return (
                <tr key={q.key}>
                  <td><label className="check"><input type="checkbox" checked={c.on} onChange={(e) => edit({ on: e.target.checked })} /><span className="mono">{q.key}</span></label></td>
                  <td className="mono">{show(q.value)}{q.uncertainty !== undefined && ` ± ${show(q.uncertainty)}`}{q.unit ? ` ${q.unit}` : ''}</td>
                  <td>
                    <input aria-label={t('Macro name of {quantity}', { quantity: q.key })} className="mono" value={c.name} disabled={!c.on} aria-invalid={wrong ? true : undefined} onChange={(e) => edit({ name: e.target.value })} />
                    {wrong && <span className="field-error">{t(PROBLEMS[wrong])}</span>}
                  </td>
                  <td><input aria-label={t('Significant digits of {quantity}', { quantity: q.key })} type="number" min={1} max={17} value={c.digits} disabled={!c.on} onChange={(e) => edit({ digits: e.target.value })} /></td>
                  <td>{q.uncertainty !== undefined && <input aria-label={t('Uncertainty digits of {quantity}', { quantity: q.key })} type="number" min={1} max={17} value={c.uncertaintyDigits} disabled={!c.on} onChange={(e) => edit({ uncertaintyDigits: e.target.value })} />}</td>
                  <td><input aria-label={t('Description of {column}', { column: q.key })} value={c.description} disabled={!c.on} onChange={(e) => edit({ description: e.target.value })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <h3>{t('Files that will be written')}</h3>
      {problem && <Notice tone="error">{problem}</Notice>}
      {!preview && !problem && <p className="hint" role="status">{invalid ? t('Correct the names to see the files.') : t('Preparing the preview…')}</p>}
      {replaces && <Notice tone="warning">{t('Some of these files exist already and will be replaced.')}</Notice>}
      {preview?.map((file) => (
        <section key={file.path} className="file-preview" aria-label={file.path}>
          <h4 className="mono">{file.path} {file.exists && <span className="badge">{t('replaces')}</span>}</h4>
          <pre tabIndex={0}>{file.text}</pre>
        </section>
      ))}
    </Dialog>
  );
}
