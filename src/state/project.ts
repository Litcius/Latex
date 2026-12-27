import { create } from 'zustand';
import { startClaims } from './claims';
import { errorMessage } from '../platform/backend';
import { backend, platform } from '../platform/platform';
import type { BuildConfig, FileNode, ProjectInfo, RecentProject } from '../platform/types';
import { appendBuildOutput, loadPdf, resetBuild, startAutoCompile } from './build';
import { flushAll, handleFsChanged, hasUnsaved, loadRecovery, openDocument, resetDocuments, useDocuments } from './documents';
import { startResearch } from './research';
import { invalidateSources } from './sources';
import { confirmAction, useUi } from './ui';
import { t } from '../i18n';

interface ProjectState {
  info: ProjectInfo | null;
  tree: FileNode | null;
  recents: RecentProject[];
  busy: boolean;
}

export const useProject = create<ProjectState>()(() => ({ info: null, tree: null, recents: [], busy: false }));

let prepare: () => Promise<unknown> = () => Promise.resolve();

/** Code a project needs before its documents can open; loaded on first use. */
export function setProjectPreparation(load: () => Promise<unknown>): void {
  prepare = load;
}

const fail = (what: string, e: unknown) => useUi.getState().notify(`${what}: ${errorMessage(e)}`, 'error');

export const projectId = (): string => useProject.getState().info?.id ?? '';

export async function loadRecents(): Promise<void> {
  try {
    useProject.setState({ recents: await backend().call('projectRecent', {}) });
  } catch (e) {
    fail(t('Cannot list recent projects'), e);
  }
}

export async function refreshTree(): Promise<void> {
  const id = projectId();
  if (!id) return;
  try {
    const tree = await backend().call('fsTree', { projectId: id });
    if (projectId() === id) useProject.setState({ tree });
  } catch (e) {
    fail(t('Cannot read the project folder'), e);
  }
}

/** Saves, then lets the user decide whether to abandon anything that could not be saved. */
export async function ensureFlushed(): Promise<boolean> {
  if (await flushAll()) return true;
  return confirmAction(
    t('Unsaved changes'),
    t('Some files could not be saved. Their recovery copies are kept and offered the next time the project opens.'),
    t('Close anyway'),
    true,
  );
}

export async function openProject(load: () => Promise<ProjectInfo>): Promise<boolean> {
  if (useProject.getState().info && !(await closeProject())) return false;
  useProject.setState({ busy: true });
  try {
    await prepare();
    const info = await load();
    resetDocuments(info.id);
    resetBuild(info.id);
    useProject.setState({ info, tree: null });
    // closed again while it was still loading: nothing more to show
    const gone = () => projectId() !== info.id;
    // The project is on screen from here on; the dialog that asked for it would take its clicks.
    const { dialog, openDialog } = useUi.getState();
    if (dialog === 'newProject' || dialog === 'importZip') openDialog(null);
    await refreshTree();
    if (gone()) return true;
    const main = info.config.rootDocument ?? info.rootCandidates[0];
    if (main) await openDocument(main).catch((e: unknown) => fail(t('Cannot open {path}', { path: main }), e));
    if (gone()) return true;
    await loadRecovery();
    await loadPdf();
    return true;
  } catch (e) {
    fail(t('Cannot open the project'), e);
    return false;
  } finally {
    useProject.setState({ busy: false });
  }
}

export async function closeProject(): Promise<boolean> {
  if (!useProject.getState().info) return true;
  if (!(await ensureFlushed())) return false;
  await leaveProject();
  return true;
}

/** Leaves the project without saving: only after `ensureFlushed` or `flushAll`. */
export async function leaveProject(): Promise<void> {
  const { info } = useProject.getState();
  if (!info) return;
  // the views go first; see `retire` in documentCore
  useProject.setState({ info: null, tree: null });
  resetDocuments('');
  resetBuild('');
  await backend().call('projectClose', { projectId: info.id }).catch(() => undefined);
  await loadRecents();
}

export async function setConfig(patch: Partial<BuildConfig>): Promise<boolean> {
  const { info } = useProject.getState();
  if (!info) return false;
  try {
    const next = await backend().call('projectSetConfig', {
      projectId: info.id, config: { ...info.config, ...patch },
    });
    useProject.setState({ info: next });
    return true;
  } catch (e) {
    fail(t('Cannot save the build settings'), e);
    return false;
  }
}

export async function setTrust(trusted: boolean): Promise<void> {
  try {
    useProject.setState({ info: await backend().call('projectSetTrust', { projectId: projectId(), trusted }) });
  } catch (e) {
    fail(t('Cannot change trust'), e);
  }
}

/** Connects backend events, auto compile and close handling. Call once per platform. */
export function startSession(): () => void {
  let treeTimer: ReturnType<typeof setTimeout> | undefined;
  const offs = [
    backend().on('fsChanged', ({ projectId: id, paths }) => {
      if (id !== projectId()) return;
      invalidateSources(paths);
      clearTimeout(treeTimer);
      treeTimer = setTimeout(() => void refreshTree(), 150);
      void handleFsChanged(paths);
    }),
    backend().on('buildOutput', ({ projectId: id, chunk }) => {
      if (id === projectId()) appendBuildOutput(chunk);
    }),
    startAutoCompile(() => useProject.getState().info?.config.autoCompile ?? false),
    startResearch(), startClaims(),
    platform().onCloseRequested(async () => {
      if (!useProject.getState().info || useDocuments.getState().docs.length === 0) return true;
      return ensureFlushed();
    }),
  ];
  window.litciusHasUnsaved = hasUnsaved;
  return () => {
    clearTimeout(treeTimer);
    offs.forEach((off) => off());
  };
}
