import { create } from 'zustand';
import { errorMessage, isAuthRequired } from '../platform/backend';
import { backend } from '../platform/platform';
import type { OpArgs, OpName, OpResult, Resolution, SyncConfig, SyncStatus } from '../platform/types';
import { flushAll, onDocumentSaved } from './documents';
import { loadAuth } from './github';
import { projectId, useProject } from './project';
import { useUi } from './ui';

interface SyncStore {
  status: SyncStatus | null;
  config: SyncConfig | null;
  connecting: boolean;
  connectError: string | null;
}

const empty: SyncStore = { status: null, config: null, connecting: false, connectError: null };
export const useSync = create<SyncStore>()(() => ({ ...empty }));

const notify = (what: string, e: unknown) => useUi.getState().notify(`${what}: ${errorMessage(e)}`, 'error');

export const isConnected = (): boolean => {
  const { status } = useSync.getState();
  return status !== null && status.state !== 'disconnected';
};

export function applyStatus(status: SyncStatus): void {
  if (status.projectId === projectId()) useSync.setState({ status });
}

export async function loadSync(): Promise<void> {
  const id = projectId();
  useSync.setState({ ...empty });
  if (!id) return;
  try {
    const [status, config] = await Promise.all([
      backend().call('syncStatus', { projectId: id }),
      backend().call('syncGetConfig', { projectId: id }),
    ]);
    if (id === projectId()) useSync.setState({ status, config });
  } catch (e) {
    notify('Cannot read the GitHub status', e);
  }
}

/** Tells the backend something was written; `manual` asks to commit and push at once. */
export function notifySaved(manual: boolean): void {
  if (!isConnected()) return;
  backend().call('syncNotifySaved', { projectId: projectId(), manual }).catch((e: unknown) => notify('GitHub sync', e));
}

/** Creates the repository and pushes. The local project is unaffected by failure. */
export async function connectRepository(repoName: string, isPrivate: boolean): Promise<boolean> {
  const id = projectId();
  useSync.setState({ connecting: true, connectError: null });
  try {
    if (!(await flushAll())) throw new Error('Some files could not be saved.');
    const status = await backend().call('syncConnect', { projectId: id, repoName, private: isPrivate });
    if (id !== projectId()) return true;
    useSync.setState({ status, config: await backend().call('syncGetConfig', { projectId: id }) });
    return true;
  } catch (e) {
    if (isAuthRequired(e)) await loadAuth();
    if (id === projectId()) useSync.setState({ connectError: errorMessage(e) });
    return false;
  } finally {
    if (id === projectId()) useSync.setState({ connecting: false });
  }
}

export async function syncNow(): Promise<void> {
  try {
    if (!(await flushAll())) return;
    applyStatus(await backend().call('syncNow', { projectId: projectId() }));
  } catch (e) {
    if (isAuthRequired(e)) await loadAuth();
    notify('Sync failed', e);
  }
}

export async function setSyncConfig(patch: Partial<SyncConfig>): Promise<void> {
  const { config } = useSync.getState();
  if (!config) return;
  const id = projectId();
  try {
    const next = await backend().call('syncSetConfig', { projectId: id, config: { ...config, ...patch } });
    useSync.setState({ config: next });
    applyStatus(await backend().call('syncStatus', { projectId: id }));
  } catch (e) {
    notify('Cannot change the sync settings', e);
  }
}

export async function resolveSyncConflicts(resolutions: Resolution[]): Promise<boolean> {
  try {
    if (!(await flushAll())) return false;
    applyStatus(await backend().call('syncConflictResolve', { projectId: projectId(), resolutions }));
    return true;
  } catch (e) {
    notify('Cannot resolve the conflict', e);
    return false;
  }
}

/** Operations after which there is something new to commit. */
const writes: ReadonlySet<OpName> = new Set<OpName>([
  'fsWriteText', 'fsWriteBinary', 'fsCreateDir', 'fsDelete', 'fsDuplicate', 'fsRename', 'snapshotRestore',
]);

/**
 * Reports every successful write once, wherever in the app it comes from. File
 * system events are not used: they also arrive late for writes already pushed.
 */
function observeWrites(): () => void {
  const target = backend();
  const original = target.call;
  target.call = async <N extends OpName>(name: N, args: OpArgs<N>) => {
    const result = await original.call(target, name, args) as OpResult<N>;
    if (writes.has(name)) notifySaved(false);
    return result;
  };
  return () => {
    target.call = original;
  };
}

/** Follows sync events and writes. Call once per platform. */
export function startSyncSession(): () => void {
  const offs = [
    backend().on('syncChanged', applyStatus),
    observeWrites(),
    // An explicit save also asks to commit and push at once.
    onDocumentSaved((_path, explicit) => {
      if (explicit) notifySaved(true);
    }),
    useProject.subscribe((s, previous) => {
      if (s.info?.id !== previous.info?.id) void loadSync();
    }),
  ];
  void loadAuth();
  return () => offs.forEach((off) => off());
}
