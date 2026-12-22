import { create } from 'zustand';
import { base64ToBytes } from '../lib/base64';
import { errorCode, errorMessage, isTrustRefusal } from '../platform/backend';
import { backend } from '../platform/platform';
import type { BuildResult, Diagnostic } from '../platform/types';
import { onDocumentSaved, saveAll } from './documents';
import { offerTrust } from './trust';
import { useUi } from './ui';
import { t } from '../i18n';

export interface Pdf { data: Uint8Array<ArrayBuffer>; rev: string }

interface BuildState {
  running: boolean;
  startedAt: number;
  result: BuildResult | null;
  diagnostics: Diagnostic[];
  log: string;
  pdf: Pdf | null;
  /** The shown PDF comes from an earlier build than the latest attempt. */
  stale: boolean;
}

const initial: BuildState = {
  running: false, startedAt: 0, result: null, diagnostics: [], log: '', pdf: null, stale: false,
};

export const useBuild = create<BuildState>()(() => ({ ...initial }));

const LOG_LIMIT = 1_000_000;
let projectId = '';
let savingForBuild = false;

export function resetBuild(id: string): void {
  projectId = id;
  useBuild.setState({ ...initial });
}

export function appendBuildOutput(chunk: string): void {
  if (useBuild.getState().running) useBuild.setState((s) => ({ log: (s.log + chunk).slice(-LOG_LIMIT) }));
}

/** Loads the last successful PDF, if the project has one. */
export async function loadPdf(): Promise<boolean> {
  const project = projectId;
  try {
    const { base64, rev } = await backend().call('buildReadPdf', { projectId });
    if (project !== projectId) return false;
    if (useBuild.getState().pdf?.rev !== rev) useBuild.setState({ pdf: { data: base64ToBytes(base64), rev } });
    return true;
  } catch (e) {
    if (errorCode(e) !== 'notFound') useUi.getState().notify(t('Cannot read the PDF: {error}', { error: errorMessage(e) }), 'error');
    return false;
  }
}

export async function compile(): Promise<BuildResult | null> {
  if (useBuild.getState().running || !projectId) return null;
  const ui = useUi.getState();
  const project = projectId;
  useBuild.setState({ running: true, startedAt: Date.now(), log: '' });
  try {
    savingForBuild = true;
    const saved = await saveAll();
    savingForBuild = false;
    if (!saved) {
      ui.notify(t('Compile stopped: some files could not be saved.'), 'error');
      return null;
    }
    const result = await backend().call('buildRun', { projectId });
    if (project !== projectId) return null;
    useBuild.setState({ result, diagnostics: result.diagnostics, log: result.log });
    if (result.status === 'success' && result.pdfAvailable) {
      await loadPdf();
      useBuild.setState({ stale: false });
    } else if (result.status !== 'cancelled') {
      useBuild.setState({ stale: useBuild.getState().pdf !== null });
      ui.setLayout({ bottom: true, bottomView: result.diagnostics.length > 0 ? 'problems' : 'log' });
    }
    return result;
  } catch (e) {
    const code = errorCode(e);
    if (code === 'toolMissing') ui.openDialog('toolchain');
    if (isTrustRefusal(e)) {
      // not awaited: this run is over, and agreeing starts a new one
      void offerTrust().then((trusted) => (trusted ? compile() : null));
      return null;
    }
    if (code === 'notTrusted') ui.openDialog('buildConfig');
    if (code !== 'cancelled') ui.notify(t('Compile failed: {error}', { error: errorMessage(e) }), 'error');
    return null;
  } finally {
    savingForBuild = false;
    if (project === projectId) useBuild.setState({ running: false });
  }
}

export async function cancelBuild(): Promise<void> {
  try {
    await backend().call('buildCancel', { projectId });
  } catch (e) {
    useUi.getState().notify(t('Cannot cancel: {error}', { error: errorMessage(e) }), 'error');
  }
}

export async function cleanBuild(): Promise<void> {
  try {
    await backend().call('buildClean', { projectId });
    useUi.getState().notify(t('Build files removed.'));
  } catch (e) {
    useUi.getState().notify(t('Cannot clean: {error}', { error: errorMessage(e) }), 'error');
  }
}

/** Recompiles after saves while `enabled` returns true. */
export function startAutoCompile(enabled: () => boolean, delayMs = 800): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    if (useBuild.getState().running) timer = setTimeout(fire, delayMs);
    else void compile();
  };
  const off = onDocumentSaved(() => {
    if (savingForBuild || !enabled()) return;
    clearTimeout(timer);
    timer = setTimeout(fire, delayMs);
  });
  return () => {
    clearTimeout(timer);
    off();
  };
}
