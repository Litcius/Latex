/**
 * Before submitting: the readiness report, and running a publication snapshot's analyses again.
 * Both only report what was looked at; neither says that the research is right.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Button } from '../../../../src/ui/controls';
import { issueSentence, stateReasons } from '../../../../src/features/publication/issueText';
import { language, tMessage } from '../../../../src/i18n';
import { msg, t, type MessageKey } from '../i18n';
import { explain } from '../lib/messages';
import type { ReadinessReport, ReproducibilityReport } from '../platform/types';
import { call, log, select, tracked, useApp } from '../state/app';
import { Notice, Select, Text } from './shared';

type Issue = ReadinessReport['issues'][number];
type Result = ReproducibilityReport['artifacts'][number];
type Snapshots = { name: string; createdAt?: string; note?: string | null; problem?: string }[];

/** Kept while the user goes to an item and back; of one workspace only. */
const useChecks = create<{ workspaceId: string; readiness: ReadinessReport | null; report: ReproducibilityReport | null; chosen: string }>()(
  () => ({ workspaceId: '', readiness: null, report: null, chosen: '' }),
);

const SEVERITY: Record<Issue['severity'], MessageKey> = { error: msg('Error'), warning: msg('Warning'), info: msg('Note') };
const ISSUES: Record<string, MessageKey> = {
  workspaceRecord: msg('A record of the workspace cannot be read'),
  interrupted: msg('A publication was interrupted'),
  missing: msg('A file is missing'),
  stale: msg('A result is out of date'),
  failed: msg('The last run failed'),
  processing: msg('A run has not finished'),
  changedByHand: msg('A generated file was changed by hand'),
  inconsistentGeneration: msg('The files of one run do not belong together'),
  unverified: msg('Whether it is current cannot be verified'),
  noProvenance: msg('How it was produced is not recorded'),
  noParameters: msg('Method and parameters are not recorded'),
  noUnit: msg('A column has no unit'),
  claim: msg('A claim needs review'),
  unread: msg('A manuscript file could not be read'),
  duplicateLabel: msg('A label is defined twice'),
  missingFile: msg('An included file is not there'),
  brokenReference: msg('A cross-reference has no target'),
  unresolvedCitation: msg('A citation has no bibliography entry'),
  compilation: msg('The last compilation had an error'),
  supplementGap: msg('The Supporting Information has a gap'),
  noSupplement: msg('There is no Supporting Information'),
  snapshot: msg('A snapshot does not verify'),
};
/** What checking a snapshot's files finds wrong with one. */
const PROBLEMS: Record<string, MessageKey> = {
  notListed: msg('not in the list of checksums'),
  missing: msg('the file is missing'),
  changed: msg('the content changed'),
  added: msg('added afterwards'),
};
const NOT_CHECKED: Record<string, MessageKey> = {
  compilation: msg('compiling the manuscript'),
  'unit consistency beyond missing units': msg('whether units agree, beyond missing ones'),
  'scientific correctness': msg('whether the science is right'),
  'compiling the manuscript': msg('compiling the manuscript'),
  'recreating the recorded software environment (the current one is used)': msg('recreating the recorded software versions (those installed now are used)'),
  'running custom scripts or notebooks': msg('running your own scripts or notebooks'),
};
const listedAs = (items: string[]) => items.map((i) => (NOT_CHECKED[i] ? t(NOT_CHECKED[i]) : i)).join(', ');

export const CLASSES: Record<ReproducibilityReport['classification'], { title: MessageKey; meaning: MessageKey; tone: 'error' | 'warning' | 'info' }> = {
  bitwise: { title: msg('Every output came out the same, byte for byte'), meaning: msg('Each recorded analysis was run again and each file is identical to the one in the snapshot.'), tone: 'info' },
  numerical: { title: msg('Every output agreed within the tolerance'), meaning: msg('Each recorded analysis was run again. Some files differ in their bytes, but their numbers agree within the tolerance.'), tone: 'info' },
  executed: { title: msg('Everything ran; only part could be compared'), meaning: msg('Some files, such as images, cannot be compared. Their content is not verified.'), tone: 'warning' },
  partial: { title: msg('Only partly checked'), meaning: msg('Something did not run or data was missing. Nothing is known about those outputs.'), tone: 'warning' },
  failed: { title: msg('The check failed'), meaning: msg('An output differs, an analysis stopped with an error, or the snapshot does not verify.'), tone: 'error' },
  notAttempted: { title: msg('Nothing was run'), meaning: msg('No recorded analysis could be run, so nothing is known about the outputs.'), tone: 'warning' },
};
const OUTCOMES: Record<Result['outcome'], { title: MessageKey; meaning: MessageKey; tone: string }> = {
  identical: { title: msg('Same bytes'), meaning: msg('Identical to the file in the snapshot.'), tone: 'info' },
  withinTolerance: { title: msg('Within tolerance'), meaning: msg('Not byte for byte: the numbers agree within the tolerance and the rest of the text is the same.'), tone: 'info' },
  different: { title: msg('Different'), meaning: msg('A number differs by more than the tolerance, or the text differs.'), tone: 'error' },
  notComparable: { title: msg('Ran, not compared'), meaning: msg('The file was made again, but this kind of file is not compared. Its content is not verified.'), tone: 'warning' },
  failed: { title: msg('Stopped with an error'), meaning: msg('Running the analysis again did not succeed.'), tone: 'error' },
  notRun: { title: msg('Not run'), meaning: msg('It was not run, so nothing is known about it.'), tone: 'warning' },
};
const ORDER = Object.keys({ different: 0, failed: 0, notRun: 0, notComparable: 0, withinTolerance: 0, identical: 0 } satisfies Record<Result['outcome'], 0>);

/** "numpy 2.1.0 → 2.2.0" for each library that differs. */
function libraries(environment: NonNullable<Result['environment']>): string[] {
  const then = (environment.then ?? {}) as Record<string, unknown>;
  const now = (environment.now ?? {}) as Record<string, unknown>;
  const none = t('not recorded');
  return [...new Set([...Object.keys(then), ...Object.keys(now)])]
    .filter((name) => JSON.stringify(then[name]) !== JSON.stringify(now[name]))
    .map((name) => `${name} ${String(then[name] ?? none)} → ${String(now[name] ?? none)}`);
}

const reason = (r: Result) => (r.reason === 'no analysis that Litcius Data Analysis can run is recorded'
  ? t('No analysis that Litcius Data Analysis can run is recorded for it.')
  : explain({ code: 'invalidInput', message: r.reason ?? '', detail: r.detail }));

/** A link to the artifact if this workspace has it; a dataset's metadata leads to the dataset. */
function Item({ id }: { id: string }) {
  const artifacts = useApp((s) => s.status!.artifacts);
  const target = artifacts.find((a) => a.artifactId === id.replace(/-metadata$/, '')) ?? artifacts.find((a) => a.artifactId === id);
  return target ? <button type="button" className="link mono" onClick={() => void select(target.artifactId)}>{id}</button> : <span className="mono">{id}</span>;
}

function Readiness({ onSnapshot }: { onSnapshot: () => void }) {
  const report = useChecks((s) => s.readiness);
  const busy = useApp((s) => s.operations.length > 0);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setError(null);
    try {
      useChecks.setState({ readiness: await tracked(t('Readiness check'), 'analysisValidate', {}) });
    } catch (e) {
      setError(explain(e));
    }
  };
  const last = report?.lastReproducibilityCheck;
  const count = (severity: Issue['severity']) => report!.issues.filter((i) => i.severity === severity).length;
  return (
    <section className="checks-part" aria-labelledby="readiness-title">
      <h3 id="readiness-title">{t('Readiness report')}</h3>
      <p className="hint">{t('Looks for problems in the files and records before submitting. Nothing is compiled or changed.')}</p>
      <div><Button disabled={busy} onClick={() => void run()}>{t('Check readiness')}</Button></div>
      {error && <Notice tone="error">{error}</Notice>}
      {report && (
        <>
          <p role="status">
            <strong>{report.ready ? t('No error was found. This does not mean the work is ready or right.') : t('There are errors to deal with.')}</strong>{' '}
            {t('Errors: {errors}, warnings: {warnings}, notes: {notes}.', { errors: count('error'), warnings: count('warning'), notes: count('info') })}
          </p>
          <ul className="findings" aria-label={t('Findings')}>
            {report.issues.map((i, n) => (
              <li key={n} className={`issue issue-${i.severity}`}>
                <strong>{t(SEVERITY[i.severity])}</strong> {ISSUES[i.code] ? t(ISSUES[i.code]!) : i.code}
                {i.artifactId && <> — <Item id={i.artifactId} /></>}
                {i.file && <> — <span className="mono">{i.projectFile ?? i.file}{i.line ? `:${i.line}` : ''}</span> <span className="hint">{t('(open it in Litcius TeX)')}</span></>}
                {i.claimId && <> — <span className="mono">{i.claimId}</span> <span className="hint">{t('(review it in Litcius TeX)')}</span></>}
                {i.code === 'snapshot' && <> — <button type="button" className="link" onClick={onSnapshot}>{t('Go to the snapshots')}</button></>}
                {/* the host's own sentence, which names what it saw */}
                <div className="hint">{stateReasons(i) ?? issueSentence(i)}</div>
              </li>
            ))}
          </ul>
          <p className="hint">{t('Not checked: {items}.', { items: listedAs(report.notChecked) })}</p>
          <p className="hint">
            {last ? t('Last reproducibility check: {when}, snapshot {name}: {result}.', {
              when: new Date(last.at).toLocaleString(language()), name: last.snapshot ?? '?',
              result: CLASSES[last.classification as ReproducibilityReport['classification']] ? t(CLASSES[last.classification as ReproducibilityReport['classification']].title) : (last.classification ?? '?'),
            }) : t('No reproducibility check has been recorded.')}
          </p>
        </>
      )}
    </section>
  );
}

function Report({ report }: { report: ReproducibilityReport }) {
  const kind = CLASSES[report.classification];
  const results = [...report.artifacts].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome));
  return (
    <>
      <Notice tone={kind.tone}>
        <p role="status"><strong>{t('Snapshot {name}', { name: report.snapshot })}: {t(kind.title)}.</strong></p>
        <p>{t(kind.meaning)}</p>
        <p>{t('Tolerance used: relative {relative}, absolute {absolute}.', { relative: report.tolerance.relative, absolute: report.tolerance.absolute })}</p>
      </Notice>
      {!report.integrity.intact && (
        <>
          <p>{t('The snapshot does not match its record, so nothing was run.')}</p>
          <ul>{report.integrity.problems.map((p) => <li key={p.path + p.problem}><span className="mono">{p.path}</span> <span>{PROBLEMS[p.problem] ? t(PROBLEMS[p.problem]!) : p.problem}</span></li>)}</ul>
        </>
      )}
      {!!report.missing?.length && <p>{t('Data not in the snapshot and not found unchanged in the workspace: {files}', { files: report.missing.join(', ') })}</p>}
      {results.length > 0 && (
        <ul className="findings" aria-label={t('Results of the check')}>
          {results.map((r) => (
            <li key={r.artifactId} className={`issue issue-${OUTCOMES[r.outcome].tone}`}>
              <strong>{t(OUTCOMES[r.outcome].title)}</strong> <Item id={r.artifactId} />
              <div>{t(OUTCOMES[r.outcome].meaning)}</div>
              {(r.reason || r.detail != null) && <div>{t('Reason: {reason}', { reason: reason(r) })}</div>}
              {r.environment && <div>{t('Libraries differ from the recorded ones: {list}', { list: libraries(r.environment).join(', ') })}</div>}
            </li>
          ))}
        </ul>
      )}
      {!!report.notDone?.length && <p className="hint">{t('Not done by this check: {items}.', { items: listedAs(report.notDone) })}</p>}
    </>
  );
}

const DEFAULTS = { relative: '1e-9', absolute: '1e-12' };

function Reproduce() {
  const { report, chosen } = useChecks();
  const busy = useApp((s) => s.operations.length > 0);
  const revision = useApp((s) => s.revision);
  const [snapshots, setSnapshots] = useState<Snapshots | null>(null);
  const [tolerance, setTolerance] = useState(DEFAULTS);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call('analysisSnapshots', {}).then(
      (r) => setSnapshots(r.snapshots),
      (e: unknown) => setError(explain(e)),
    );
  }, [revision]);

  const usable = snapshots?.filter((s) => !s.problem) ?? [];
  const name = usable.some((s) => s.name === chosen) ? chosen : (usable.at(-1)?.name ?? '');
  const number = (text: string) => (text.trim() && Number(text) >= 0 && Number.isFinite(Number(text)) ? Number(text) : null);
  const relative = number(tolerance.relative);
  const absolute = number(tolerance.absolute);
  const invalid = t('Enter a number that is not negative.');

  const run = async () => {
    setError(null);
    setRunning(true);
    useChecks.setState({ report: null });
    const label = t('Check {name}', { name });
    try {
      // unchanged fields leave the host's own tolerance in force
      const kept = tolerance.relative === DEFAULTS.relative && tolerance.absolute === DEFAULTS.absolute;
      useChecks.setState({ report: await tracked(label, 'analysisReproduce', { name, ...(!kept && { tolerance: { relative: relative!, absolute: absolute! } }) }) });
    } catch (e) {
      // no report: a cancelled check says nothing about the research
      if ((e as { code?: string }).code === 'cancelled') log(t('{label}: cancelled', { label }));
      setError((e as { code?: string }).code === 'cancelled' ? t('Cancelled. There is no result.') : explain(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="checks-part" aria-labelledby="reproduce-title">
      <h3 id="reproduce-title" tabIndex={-1}>{t('Reproducibility check')}</h3>
      <p className="hint">{t('Runs the recorded analyses of a snapshot again, in a temporary folder, and compares the outputs. Your results are not touched.')}</p>
      {snapshots && !snapshots.length && <p>{t('There is no snapshot yet. Make one in Litcius TeX with the command “Publication snapshots…”.')}</p>}
      {snapshots?.filter((s) => s.problem).map((s) => <Notice key={s.name} tone="warning">{s.name}: {tMessage(s.problem!)}</Notice>)}
      {usable.length > 0 && (
        <>
          <div className="field-row">
            <Select
              label={t('Snapshot')} value={name} onChange={(v) => useChecks.setState({ chosen: v, report: null })}
              options={usable.map((s): [string, string] => [s.name, [s.name, s.createdAt && new Date(s.createdAt).toLocaleString(language()), s.note].filter(Boolean).join(' · ')])}
            />
            <Text label={t('Relative tolerance')} value={tolerance.relative} error={relative === null ? invalid : null} onChange={(v) => setTolerance((x) => ({ ...x, relative: v }))} />
            <Text label={t('Absolute tolerance')} value={tolerance.absolute} error={absolute === null ? invalid : null} onChange={(v) => setTolerance((x) => ({ ...x, absolute: v }))} />
          </div>
          <div><Button tone="primary" disabled={busy || !name || relative === null || absolute === null} onClick={() => void run()}>{t('Run the check')}</Button></div>
        </>
      )}
      {running && <p role="status">{t('Running. Progress and Cancel are in the bar at the bottom.')}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {report && <Report report={report} />}
    </section>
  );
}

export function Publication() {
  const workspaceId = useApp((s) => s.status!.workspaceId);
  if (useChecks.getState().workspaceId !== workspaceId) useChecks.setState({ workspaceId, readiness: null, report: null, chosen: '' });
  const toSnapshots = () => document.getElementById('reproduce-title')?.focus();
  return (
    <div className="view publication-checks">
      <h2>{t('Before submitting')}</h2>
      <Readiness onSnapshot={toSnapshots} />
      <Reproduce />
    </div>
  );
}
