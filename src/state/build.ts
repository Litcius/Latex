import { create } from 'zustand';
import { base64ToBytes } from '../lib/base64';
import { errorCode, errorMessage, isTrustRefusal } from '../platform/backend';
import { backend } from '../platform/platform';
import type { BuildResult, Diagnostic } from '../platform/types';
import { onDocumentSaved, saveAll } from './documents';
import { prepareResearchBuild } from './research';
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
  /** where the backend wrote the PDF of the last successful compile */
  pdfPath: string | null;
  /** The shown PDF comes from an earlier build than the latest attempt. */
  stale: boolean;
  /** What the shown PDF was built from; null is the main document. */
  pdfDocument: string | null;
  /** Why the latest attempt never produced a result; shown until the next one. */
  problem: string | null;
}

const initial: BuildState = {
  running: false, startedAt: 0, result: null, diagnostics: [], log: '', pdf: null, pdfPath: null, pdfDocument: null, stale: false, problem: null,
};

export const useBuild = create<BuildState>()(() => ({ ...initial }));

const LOG_LIMIT = 1_000_000;
let projectId = '';
/** Counts resets, so that a compile of a project that was closed reports nothing. */
let session = 0;
let savingForBuild = false;

export function resetBuild(id: string): void {
  projectId = id;
  session++;
  useBuild.setState({ ...initial });
}

export function appendBuildOutput(chunk: string): void {
  if (useBuild.getState().running) useBuild.setState((s) => ({ log: (s.log + chunk).slice(-LOG_LIMIT) }));
}

/** Loads the last successful PDF, if the project has one. */
export async function loadPdf(): Promise<boolean> {
  const project = projectId;
  try {
    const { base64, rev, document } = await backend().call('buildReadPdf', { projectId });
    if (project !== projectId) return false;
    if (useBuild.getState().pdf?.rev !== rev) useBuild.setState({ pdf: { data: base64ToBytes(base64), rev } });
    useBuild.setState({ pdfDocument: document });
    return true;
  } catch (e) {
    if (errorCode(e) !== 'notFound') useUi.getState().notify(t('Cannot read the PDF: {error}', { error: errorMessage(e) }), 'error');
    return false;
  }
}

/** `document` builds that file instead of the main one, which stays the project's setting. */
export async function compile(document?: string): Promise<BuildResult | null> {
  if (useBuild.getState().running || !projectId) return null;
  const ui = useUi.getState();
  const started = session;
  const left = () => started !== session;
  useBuild.setState({ running: true, startedAt: Date.now(), log: '', problem: null });
  /** a message that disappears is not enough to say why nothing was built */
  const fail = (problem: string) => {
    if (!left()) useBuild.setState({ problem });
  };
  try {
    savingForBuild = true;
    const saved = await saveAll();
    savingForBuild = false;
    if (left()) return null;
    if (!saved) {
      fail(t('Compile stopped: some files could not be saved.'));
      ui.notify(t('Compile stopped: some files could not be saved.'), 'error');
      return null;
    }
    // linked research copies are brought up to date first
    if (!(await prepareResearchBuild(() => void compile(document)))) {
      fail(t('Results are being published'));
      return null;
    }
    if (left()) return null;
    const result = await backend().call('buildRun', { projectId, ...(document !== undefined && { rootDocument: document }) });
    if (left()) return null;
    useBuild.setState({ result, diagnostics: result.diagnostics, log: result.log });
    if (result.pdfPath) useBuild.setState({ pdfPath: result.pdfPath });
    if (result.status === 'success' && result.pdfAvailable) {
      await loadPdf();
      if (!left()) useBuild.setState({ stale: false });
    } else if (result.status !== 'cancelled') {
      useBuild.setState({ stale: useBuild.getState().pdf !== null });
      ui.setLayout({ bottom: true, bottomView: result.diagnostics.length > 0 ? 'problems' : 'log' });
    }
    return result;
  } catch (e) {
    if (left()) return null;
    const code = errorCode(e);
    if (code === 'toolMissing') ui.openDialog('toolchain');
    if (isTrustRefusal(e)) {
      fail(t('Compiling this project needs your trust'));
      // not awaited: this run is over, and agreeing starts a new one
      void offerTrust(e).then((trusted) => (trusted ? compile(document) : null));
      return null;
    }
    if (code === 'notTrusted') ui.openDialog('buildConfig');
    if (code !== 'cancelled') {
      fail(t('Compile failed: {error}', { error: errorMessage(e) }));
      ui.notify(t('Compile failed: {error}', { error: errorMessage(e) }), 'error');
    }
    return null;
  } finally {
    savingForBuild = false;
    if (!left()) useBuild.setState({ running: false });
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
