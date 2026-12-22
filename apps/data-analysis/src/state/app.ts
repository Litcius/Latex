/** The open workspace, running operations and the log. */
import { create } from 'zustand';
import { confirmAction, useUi } from '../../../../src/state/ui';
import { t } from '../i18n';
import type { RecentWorkspace, RuntimeInfo, StepReport, Status } from '../model';
import type { OpArgs, OpName, OpResult } from '../platform/types';
import { platform, type Progress, toBackendError } from '../platform/backend';
import { explain } from '../lib/messages';

export interface LogEntry { id: number; time: number; level: 'info' | 'error'; text: string }
export interface Operation { requestId: string; label: string; progress?: Progress; cancelling?: boolean }
export interface Run { pipelineId: string; datasetId: string; steps: StepReport[]; rows: number }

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
  /** Grows whenever files may have changed, so that open data is read again. */
  revision: number;
}

export const useApp = create<State>()(() => ({
  status: null, runtime: null, selected: null, operations: [], log: [], runs: {}, regenerated: null, revision: 0, recent: [], unsaved: false,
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

export function call<N extends OpName>(name: N, args: Args<N>, requestId?: string): Promise<OpResult<N>> {
  const workspaceId = useApp.getState().status?.workspaceId;
  return platform().backend.call(name, { ...(workspaceId && { workspaceId }), ...(requestId && { requestId }), ...args } as unknown as OpArgs<N>);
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
  useApp.setState({ status, selected: null, runs: {}, regenerated: null, unsaved: false });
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
  if (selected !== useApp.getState().selected && (await mayLeave())) useApp.setState({ selected });
}

export async function regenerate(artifactId?: string): Promise<void> {
  const label = artifactId ? t('Regenerate {name}', { name: artifactId }) : t('Regenerate all');
  useApp.setState({ regenerated: null });
  try {
    const result = await tracked(label, 'analysisRegenerate', artifactId ? { artifactId } : {});
    for (const f of result.failed) log(t('{label} failed: {error}', { label: f.artifactId, error: explain(f.error) }), 'error');
    for (const s of result.skipped) log(t('{name} was skipped: {reason}', { name: s.artifactId, reason: s.reason }));
    useApp.setState({ regenerated: result });
  } catch (e) {
    report(label, e);
  }
  await refresh();
}

export async function recover(): Promise<void> {
  try {
    const result = await call('analysisRecover', {});
    for (const r of result.recovered) log(`${r.id}: ${r.outcome}${r.message ? ` (${r.message})` : ''}`, r.outcome === 'blocked' ? 'error' : 'info');
    useApp.setState((s) => ({ status: result.status, revision: s.revision + 1 }));
  } catch (e) {
    report(t('Recover'), e);
  }
}
