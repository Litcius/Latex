/** The open workspace, running operations and the log. */
import type { RecordedJob } from '../platform/types';
import { create } from 'zustand';
import { tMessage } from '../../../../src/i18n';
import { confirmAction, useUi } from '../../../../src/state/ui';
import { t } from '../i18n';
import type { RecentWorkspace, RuntimeInfo, StepReport, Status } from '../model';
import type { OpArgs, OpName, OpResult } from '../platform/types';
import { platform, type Progress, toBackendError } from '../platform/backend';
import { explain, largeTable, largeText, type LargeTable } from '../lib/messages';

export interface LogEntry { id: number; time: number; level: 'info' | 'error'; text: string }
export interface Operation { requestId: string; label: string; progress?: Progress; cancelling?: boolean }
export interface Run { pipelineId: string; datasetId: string; steps: StepReport[]; rows: number }

export const IMPACT = ':impact';
export const PUBLICATION = ':publication';
export interface Reopen { seq: number; job: RecordedJob; stem?: string }

interface State {
  status: Status | null;
  runtime: RuntimeInfo | null;
  selected: string | null;
  operations: Operation[];
  log: LogEntry[];
  /** Step reports of pipeline runs of this session, by output dataset. */
  runs: Record<string, Run>;
  /** What the last regeneration could not do. */
  regenerated: OpResult<'analysisRegenerate'> | null;
  recent: RecentWorkspace[];
  /** Set while a pipeline editor holds changes that are not saved. */
  unsaved: boolean;
  /** Artifacts whose change the impact view reports; null for whatever changed. */
  impactOf: string[] | null;
  /** A published result whose settings are to fill a form again. */
  reopen: Reopen | null;
  /** Grows whenever files may have changed, so that open data is read again. */
  revision: number;
}

export const useApp = create<State>()(() => ({
  status: null, runtime: null, selected: null, operations: [], log: [], runs: {}, regenerated: null, revision: 0, recent: [], unsaved: false, impactOf: null, reopen: null,
}));

let entry = 0;
export function log(text: string, level: LogEntry['level'] = 'info'): void {
  useApp.setState((s) => ({ log: [...s.log.slice(-499), { id: ++entry, time: Date.now(), level, text }] }));
}

/** Logs a failure and shows it; a cancel is only logged. */
export function report(label: string, e: unknown): void {
  if (toBackendError(e).code === 'cancelled') return log(t('{label}: cancelled', { label }));
  const text = t('{label} failed: {error}', { label, error: explain(e) });
  log(text, 'error');
  useUi.getState().notify(text, 'error');
}

/** The arguments of an operation without what `call` adds. */
export type Args<N extends OpName> = Omit<OpArgs<N>, 'workspaceId' | 'requestId'>;

const send = <N extends OpName>(name: N, args: Args<N>, requestId?: string): Promise<OpResult<N>> => {
  const workspaceId = useApp.getState().status?.workspaceId;
  return platform().backend.call(name, { ...(workspaceId && { workspaceId }), ...(requestId && { requestId }), ...args } as unknown as OpArgs<N>);
};

/** Tables the user said no to; asked again after they next choose something in the explorer. */
const declined = new Set<string>();
const asking = new Map<string, Promise<boolean>>();

/** Asks once before a large table is loaded on this computer, and records a yes. */
export function consentTo(table: LargeTable & { artifactId: string }): Promise<boolean> {
  const key = `${table.artifactId}:${table.cells}`;
  if (declined.has(key)) return Promise.resolve(false);
  let answer = asking.get(key);
  if (!answer) {
    answer = (async () => {
      const yes = await confirmAction(t('Open the large table?'), `${table.artifactId}. ${largeText(table)}`, t('Open the large table'), false);
      if (yes) await send('analysisAcceptLarge', { artifactId: table.artifactId, acceptCells: table.cells });
      else declined.add(key);
      return yes;
    })().finally(() => asking.delete(key));
    asking.set(key, answer);
  }
  return answer;
}

/** The refusal of a dataset's table that the user may allow; an import asks in its own window. */
const askable = (e: unknown) => {
  const table = largeTable(e);
  return table?.confirmable && table.artifactId ? table as LargeTable & { artifactId: string } : null;
};

export async function call<N extends OpName>(name: N, args: Args<N>, requestId?: string): Promise<OpResult<N>> {
  // an operation with two large inputs asks twice; a table already allowed is not asked about again
  const allowed = new Set<string>();
  for (;;) {
    try {
      return await send(name, args, requestId);
    } catch (e) {
      const table = askable(e);
      if (!table || allowed.has(table.artifactId) || !(await consentTo(table))) throw e;
      allowed.add(table.artifactId);
    }
  }
}

/** A call that shows in the status bar with its progress and can be cancelled. */
export async function tracked<N extends OpName>(label: string, name: N, args: Args<N>): Promise<OpResult<N>> {
  const requestId = crypto.randomUUID();
  useApp.setState((s) => ({ operations: [...s.operations, { requestId, label }] }));
  log(t('{label}: started', { label }));
  try {
    const result = await call(name, args, requestId);
    log(t('{label}: finished', { label }));
    return result;
  } finally {
    useApp.setState((s) => ({ operations: s.operations.filter((o) => o.requestId !== requestId) }));
  }
}

export async function cancel(requestId: string): Promise<void> {
  useApp.setState((s) => ({ operations: s.operations.map((o) => (o.requestId === requestId ? { ...o, cancelling: true } : o)) }));
  await platform().backend.call('analysisCancel', { requestId }).catch((e: unknown) => report(t('Cancel'), e));
}

export function startSession(): () => void {
  return platform().backend.onProgress((progress) => {
    useApp.setState((s) => ({ operations: s.operations.map((o) => (o.requestId === progress.requestId ? { ...o, progress } : o)) }));
  });
}

const unavailable = (e: unknown): RuntimeInfo => ({ available: false, python: null, source: null, problem: { code: toBackendError(e).code, message: explain(e) } });

export async function checkRuntime(): Promise<void> {
  try {
    useApp.setState({ runtime: await platform().backend.call('analysisRuntime', {}) });
  } catch (e) {
    useApp.setState({ runtime: unavailable(e) });
  }
}

export async function setPython(path: string | null): Promise<void> {
  try {
    useApp.setState({ runtime: await platform().backend.call('analysisSetPython', { path }) });
  } catch (e) {
    report(t('Choose the Python interpreter'), e);
  }
}

export async function loadRecent(): Promise<void> {
  try {
    useApp.setState({ recent: await platform().backend.call('analysisRecent', {}) });
  } catch (e) {
    report(t('Recent'), e);
  }
}

export async function forgetRecent(root: string): Promise<void> {
  try {
    useApp.setState({ recent: await platform().backend.call('analysisRemoveRecent', { root }) });
  } catch (e) {
    report(t('Recent'), e);
  }
}

function opened(status: Status): void {
  useApp.setState({ status, selected: null, runs: {}, regenerated: null, unsaved: false, impactOf: null, reopen: null });
  log(t('Opened {root}', { root: status.root }));
}

export async function openWorkspace(root: string, create?: { name: string }): Promise<boolean> {
  try {
    opened(await platform().backend.call(create ? 'analysisCreate' : 'analysisOpen', { root, ...(create?.name ? { name: create.name } : {}) }));
    return true;
  } catch (e) {
    report(create ? t('Create workspace') : t('Open workspace'), e);
    return false;
  }
}

/** Asks before unsaved pipeline changes are left behind. */
export async function mayLeave(): Promise<boolean> {
  if (!useApp.getState().unsaved) return true;
  if (!(await confirmAction(t('Unsaved changes'), t('Your changes are not saved.'), t('Discard them'), true))) return false;
  useApp.setState({ unsaved: false });
  return true;
}

export async function closeWorkspace(): Promise<void> {
  if (!(await mayLeave())) return;
  useApp.setState({ status: null, selected: null });
  await loadRecent();
}

export async function refresh(): Promise<void> {
  if (!useApp.getState().status) return;
  try {
    const status = await call('analysisStatus', {});
    useApp.setState((s) => ({ status, revision: s.revision + 1 }));
  } catch (e) {
    report(t('Refresh'), e);
  }
}

export async function select(selected: string | null): Promise<void> {
  declined.clear();
  if (selected !== useApp.getState().selected && (await mayLeave())) useApp.setState({ selected, reopen: null });
}

/**
 * Opens the impact view if the change of these artifacts reaches something: results built on them,
 * or places in a manuscript. After a regeneration only changed files count.
 */
export async function showImpact(changed: string[] | null, onlyIfChanged = false): Promise<void> {
  if (changed && !changed.length) return;
  try {
    const found = await call('analysisImpact', changed ? { changed } : {});
    const reaches = found.occurrences.length > 0 || found.artifacts.some((a) => (onlyIfChanged ? a.contentChanged !== false : !a.source));
    if (reaches && (await mayLeave())) useApp.setState({ selected: IMPACT, impactOf: changed, reopen: null });
  } catch (e) {
    report(t('Impact'), e);
  }
}

/** Takes a published result back to the form that made it. */
export async function reopenResult(artifactId: string): Promise<void> {
  try {
    const { job } = await call('analysisRecorded', { artifactId });
    if (!job || job.kind === 'pipeline' || job.kind === 'figure') return;
    const all = useApp.getState().status!.artifacts;
    if (!all.some((a) => a.artifactId === job.dataset)) {
      useUi.getState().notify(t('The dataset {name} this was computed from is not in the workspace any more.', { name: job.dataset }), 'error');
      return;
    }
    const values = all.find((a) => a.artifactId === `${job.outputId}-values`);
    const stem = values?.path.split('/').pop()?.replace(/\.[^.]+$/, '');
    await select(job.dataset);
    if (useApp.getState().selected === job.dataset) useApp.setState({ reopen: { seq: ++entry, job, ...(stem && { stem }) } });
  } catch (e) {
    report(t('Open in its form'), e);
  }
}

export async function regenerate(artifactId?: string): Promise<void> {
  const label = artifactId ? t('Regenerate {name}', { name: artifactId }) : t('Regenerate all');
  useApp.setState({ regenerated: null });
  try {
    let result = await tracked(label, 'analysisRegenerate', artifactId ? { artifactId } : {});
    // tables refused one by one: ask about each, then run what failed again
    const refused = new Set<string>();
    for (;;) {
      let again = false;
      for (const f of result.failed) {
        const table = askable(f.error);
        if (table && !refused.has(table.artifactId)) {
          refused.add(table.artifactId);
          if (await consentTo(table)) again = true;
        }
      }
      if (!again) break;
      const next = await tracked(label, 'analysisRegenerate', artifactId ? { artifactId } : {});
      result = { ...next, regenerated: [...new Set([...result.regenerated, ...next.regenerated])] };
    }
    for (const f of result.failed) log(t('{label} failed: {error}', { label: f.artifactId, error: explain(f.error) }), 'error');
    for (const s of result.skipped) log(t('{name} was skipped: {reason}', { name: s.artifactId, reason: tMessage(s.reason) }));
    useApp.setState({ regenerated: result });
    await refresh();
    await showImpact(result.regenerated, true);
    return;
  } catch (e) {
    report(label, e);
  }
  await refresh();
}

export async function recover(): Promise<void> {
  try {
    const result = await call('analysisRecover', {});
    for (const r of result.recovered) log(`${r.id}: ${r.outcome}${r.message ? ` (${tMessage(r.message)})` : ''}`, r.outcome === 'blocked' ? 'error' : 'info');
    useApp.setState((s) => ({ status: result.status, revision: s.revision + 1 }));
  } catch (e) {
    report(t('Recover'), e);
  }
}
