import { create } from 'zustand';
import { errorCode, errorMessage, isAuthRequired } from '../platform/backend';
import { backend } from '../platform/platform';
import type { OpArgs, OpName, OpResult, Resolution, SyncConfig, SyncStatus } from '../platform/types';
import { flushAll, onDocumentSaved } from './documents';
import { loadAuth } from './github';
import { isWithin } from '../lib/paths';
import { projectId, useProject } from './project';
import { useUi } from './ui';
import { t } from '../i18n';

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
    notify(t('Cannot read the GitHub status'), e);
  }
}

/** Tells the backend something was written; `manual` asks to commit and push at once. */
export function notifySaved(manual: boolean): void {
  if (!isConnected()) return;
  backend().call('syncNotifySaved', { projectId: projectId(), manual }).catch((e: unknown) => notify(t('GitHub sync'), e));
}

/** Creates the repository and pushes. The local project is unaffected by failure. */
export async function connectRepository(repoName: string, isPrivate: boolean): Promise<boolean> {
  const id = projectId();
  useSync.setState({ connecting: true, connectError: null });
  try {
    if (!(await flushAll())) throw new Error(t('Some files could not be saved.'));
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
    notify(t('Sync failed'), e);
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
    notify(t('Cannot change the sync settings'), e);
  }
}

/** While a merge is being written, files and the last commit disagree for a moment. */
let resolving = false;

export async function resolveSyncConflicts(resolutions: Resolution[]): Promise<boolean> {
  resolving = true;
  try {
    if (!(await flushAll())) return false;
    applyStatus(await backend().call('syncConflictResolve', { projectId: projectId(), resolutions }));
    return true;
  } catch (e) {
    notify(t('Cannot resolve the conflict'), e);
    return false;
  } finally {
    resolving = false;
  }
}

/** Operations after which there is something new to commit. */
const writes: ReadonlySet<OpName> = new Set<OpName>([
  'fsWriteText', 'fsWriteBinary', 'fsCreateDir', 'fsDelete', 'fsDuplicate', 'fsRename', 'fsExtractZip', 'snapshotRestore',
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

const EXTERNAL_DELAY_MS = 1000;
/** Beyond this many changed files, ask for a sync without looking at each. */
const COMPARE_LIMIT = 20;

/** The text of a file now or in a commit; null when it does not exist there. */
async function textOf(read: Promise<{ text: string }>): Promise<string | null> {
  try {
    return (await read).text;
  } catch (e) {
    if (errorCode(e) === 'notFound') return null;
    throw e;
  }
}

/**
 * Whether any of `paths` differs from the last commit. Our own uploaded writes and the
 * files a merge wrote are already committed, so they compare equal however late their
 * events arrive. What cannot be compared (folders, binary files) counts as changed.
 */
async function uncommitted(id: string, paths: readonly string[]): Promise<boolean> {
  if (!paths.length || paths.length > COMPARE_LIMIT) return true;
  try {
    const [head] = await backend().call('gitLog', { projectId: id, limit: 1 });
    if (!head) return true;
    for (const path of paths) {
      const [now, then] = await Promise.all([
        textOf(backend().call('fsReadText', { projectId: id, path })),
        textOf(backend().call('gitReadFile', { projectId: id, commit: head.id, path })),
      ]);
      if (now !== then) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Changes made by other programs are uploaded like autosaves. */
function observeExternalChanges(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let changed = new Set<string>();
  let everything = false;
  let project = '';
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), EXTERNAL_DELAY_MS);
  };
  const check = async () => {
    if (project !== projectId()) return;
    // A running sync may still be writing and has not committed yet: look afterwards.
    if (resolving || useSync.getState().status?.state === 'syncing') return schedule();
    const paths = everything ? [] : [...changed];
    changed = new Set();
    everything = false;
    if (await uncommitted(project, paths) && project === projectId()) notifySaved(false);
  };
  const off = backend().on('fsChanged', ({ projectId: id, paths }) => {
    if (id !== projectId() || !isConnected()) return;
    if (id !== project) {
      project = id;
      changed = new Set();
      everything = false;
    }
    const internal = ['.git', '.litcius/build', '.litcius/trash', useProject.getState().info?.config.buildDir ?? 'build'];
    const relevant = paths.filter((p) => !internal.some((dir) => isWithin(p, dir)));
    if (paths.length && !relevant.length) return;
    everything ||= !paths.length;
    relevant.forEach((p) => changed.add(p));
    schedule();
  });
  return () => {
    clearTimeout(timer);
    off();
  };
}

/** Follows sync events and writes. Call once per platform. */
export function startSyncSession(): () => void {
  const offs = [
    backend().on('syncChanged', applyStatus),
    observeWrites(),
    observeExternalChanges(),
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
