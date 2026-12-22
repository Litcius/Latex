/**
 * The research workspace of the open project (docs/architecture/research.md): its status,
 * access, the artifact being inspected and what happens before a build.
 */
import { create } from 'zustand';
import { t, tMessage } from '../i18n';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { ResearchArtifact, ResearchStatus, ResearchValue } from '../platform/types';
import { projectId, refreshTree, useProject } from './project';
import { ask, confirmAction, useUi } from './ui';

export interface Refresh { updated: string[]; skipped: { path: string; reason: string }[] }
export interface Chooser { values: ResearchValue[]; resolve: (name: string | null) => void }

interface ResearchState {
  status: ResearchStatus | null;
  error: string | null;
  /** the artifact whose provenance is shown; null shows the list */
  selected: string | null;
  detail: ResearchArtifact | null;
  /** artifacts found where the user asked; empty means none is linked there */
  found: string[] | null;
  lastRefresh: Refresh | null;
  chooser: Chooser | null;
}

const empty: ResearchState = { status: null, error: null, selected: null, detail: null, found: null, lastRefresh: null, chooser: null };

export const useResearch = create<ResearchState>()(() => empty);

export const granted = (status: ResearchStatus | null): boolean => status?.workspace?.access === 'granted';

const fail = (what: string, e: unknown) => useUi.getState().notify(`${what}: ${tMessage(errorMessage(e))}`, 'error');

/** Reads the status again; answers for another project are dropped. */
export async function loadResearch(): Promise<ResearchStatus | null> {
  const id = projectId();
  if (!id) return null;
  try {
    const status = await backend().call('researchStatus', { projectId: id });
    if (projectId() !== id) return null;
    useResearch.setState({ status, error: null });
    const { selected } = useResearch.getState();
    if (selected) await loadDetail(selected);
    return status;
  } catch (e) {
    if (projectId() === id) useResearch.setState({ error: errorMessage(e) });
    return null;
  }
}

async function loadDetail(artifactId: string): Promise<void> {
  const id = projectId();
  try {
    const detail = await backend().call('researchArtifact', { projectId: id, artifactId });
    if (projectId() === id && useResearch.getState().selected === artifactId) useResearch.setState({ detail });
  } catch (e) {
    useResearch.setState({ selected: null, detail: null });
    fail(t('Cannot read the artifact'), e);
  }
}

const showPanel = () => {
  const ui = useUi.getState();
  if (ui.focusMode) ui.toggleFocusMode();
  ui.setLayout({ sidebar: true, sidebarView: 'research' });
};

export function inspect(artifactId: string | null): void {
  useResearch.setState({ selected: artifactId, detail: null, found: null });
  if (artifactId) {
    showPanel();
    void loadDetail(artifactId);
  }
}

/** Shows what a lookup found: one artifact, a choice of several, or that there is none. */
export function showFound(ids: string[]): void {
  if (ids.length === 1) return inspect(ids[0]!);
  useResearch.setState({ selected: null, detail: null, found: ids });
  showPanel();
}

export async function allowWorkspace(root: string): Promise<void> {
  const agreed = await confirmAction(
    t('Allow this project to use a research workspace?'),
    t('Folder: {root}\nThis project may then read the artifacts of that workspace, register artifact manifests in it and copy artifact files into itself. The compiler and the editor stay confined to the project folder. You can withdraw this at any time.', { root }),
    t('Allow access'),
  );
  if (agreed) await setAccess(root, true);
}

export async function setAccess(root: string, allow: boolean): Promise<void> {
  try {
    const status = await backend().call('researchAllow', { projectId: projectId(), root, allow });
    useResearch.setState({ status, selected: null, detail: null, found: null });
  } catch (e) {
    fail(t('Cannot change access to the workspace'), e);
  }
}

export async function createWorkspace(): Promise<void> {
  const info = useProject.getState().info;
  if (!info) return;
  const agreed = await confirmAction(
    t('Create a research workspace?'),
    t('This adds a .litcius folder with workspace.json to {root}. No existing file is changed.', { root: info.root }),
    t('Create workspace'),
  );
  if (!agreed) return;
  try {
    const status = await backend().call('researchInit', { projectId: info.id, name: info.name });
    useResearch.setState({ status });
    await refreshTree();
  } catch (e) {
    fail(t('Cannot create the workspace'), e);
  }
}

/** Which value of a set to insert; null when the user gives up. */
export function chooseValue(values: ResearchValue[]): Promise<string | null> {
  return new Promise((done) => {
    useResearch.setState({
      chooser: {
        values,
        resolve: (name) => {
          useResearch.setState({ chooser: null });
          done(name);
        },
      },
    });
  });
}

async function refreshCopies(): Promise<void> {
  const result = await backend().call('researchRefresh', { projectId: projectId() });
  useResearch.setState({ lastRefresh: result });
  const notify = useUi.getState().notify;
  if (result.updated.length) notify(t('Updated linked copies: {paths}', { paths: result.updated.join(', ') }));
  if (result.skipped.length) {
    const why = result.skipped.map((s) => `${s.path}: ${tMessage(s.reason)}`).join('; ');
    notify(t('Linked copies not updated: {why}', { why }), 'error');
  }
  if (result.updated.length) await refreshTree();
}

/** Whether a publication died half way, which only an explicit recovery repairs. */
export const isInterrupted = (status: ResearchStatus): boolean =>
  status.publicationPending && status.problems.some((p) => p.message === 'a publication was interrupted; run recovery');

const OTHER_COMPUTER = 'interrupted on another computer';

/** Finishes or undoes interrupted publications. Changes result files, so only ever on request. */
export async function recoverPublications(): Promise<void> {
  const root = useResearch.getState().status?.workspace?.root;
  if (!root) return;
  const confirmed = await confirmAction(
    t('Recover the interrupted publication?'),
    t('This finishes or undoes the publication by changing result files in {root}.', { root }),
    t('Recover'),
  );
  if (confirmed) await recover(false);
}

async function recover(force: boolean): Promise<void> {
  const id = projectId();
  try {
    const { recovered, status } = await backend().call('researchRecover', { projectId: id, ...(force && { force }) });
    if (id !== projectId()) return;
    useResearch.setState({ status });
    const { notify } = useUi.getState();
    const done = recovered.filter((r) => r.outcome !== 'blocked').length;
    if (done) notify(t('Recovered publications: {count}', { count: done }));
    const blocked = recovered.filter((r) => r.outcome === 'blocked');
    for (const r of blocked) {
      notify(t('Not recovered, nothing changed: {reason}', { reason: tMessage(r.message ?? '') }), 'error');
    }
    if (!force && blocked.some((r) => r.message === OTHER_COMPUTER) && await confirmAction(
      t('Recover a publication from another computer?'),
      t('It was interrupted on another computer. Recover it only if nothing is still writing these results there.'),
      t('Recover anyway'), true,
    )) await recover(true);
  } catch (e) {
    fail(t('Cannot recover the publication'), e);
  }
}

async function explainPending(retry: () => void, interrupted: boolean): Promise<void> {
  const answer = await ask({
    title: t('Results are being published'),
    message: t('The analysis results of this workspace are being written, or a publication was interrupted. Compiling now could mix old and new results, so nothing was compiled.'),
    choices: [
      { id: 'cancel', label: t('Cancel') },
      ...(interrupted ? [{ id: 'show', label: t('Show research artifacts') }] : []),
      { id: 'retry', label: t('Try again'), tone: 'primary' as const },
    ],
  });
  if (answer?.choice === 'retry') retry();
  if (answer?.choice === 'show') showPanel();
}

/**
 * Before a build: brings linked copies up to date. False means do not build now, because a
 * publication is unfinished; `retry` builds again if the user asks.
 */
export async function prepareResearchBuild(retry: () => void): Promise<boolean> {
  const status = await loadResearch();
  if (!status || !granted(status)) return true;
  if (status.publicationPending) {
    // not awaited: this build is over, and retrying starts a new one
    void explainPending(retry, isInterrupted(status));
    return false;
  }
  if (!status.links.length) return true;
  try {
    await refreshCopies();
    await loadResearch();
  } catch (e) {
    fail(t('Cannot update the linked copies'), e);
  }
  return true;
}

/** Follows the open project and changes in its workspace. */
export function startResearch(): () => void {
  let open = '';
  const follow = () => {
    const next = projectId();
    if (next === open) return;
    open = next;
    useResearch.getState().chooser?.resolve(null);
    useResearch.setState(empty);
    void loadResearch();
  };
  const offs = [
    useProject.subscribe(follow),
    backend().on('researchChanged', ({ projectId: id }) => {
      if (id === projectId()) void loadResearch();
    }),
  ];
  follow();
  return () => offs.forEach((off) => off());
}
