/** The status a tester program reads; the format is docs/qa-interface.ko.md. Pure. */
import type { ProjectInfo } from '../platform/types';
import type { useBuild } from '../state/build';
import type { Doc } from '../state/documents';
import type { EditorKind, Question, Toast, ViewMode } from '../state/ui';
import type { RenderState } from './renders';

export interface QaInput {
  sequence: number;
  now: Date;
  version: string;
  language: string;
  /** the error screen's text, while it shows */
  crash: string | null;
  /** a project is being opened */
  busy: boolean;
  info: ProjectInfo | null;
  docs: Doc[];
  activeId: number | null;
  cursor: { line: number; column: number };
  mode: ViewMode;
  editor: EditorKind;
  build: ReturnType<typeof useBuild.getState>;
  dialog: string | null;
  questions: Pick<Question, 'title' | 'message'>[];
  updateBanner: boolean;
  toasts: Toast[];
  renders: RenderState[];
}

const DIAGNOSTICS = 200;
/** Keeps any one message from filling the file. */
const short = (text: string) => text.slice(0, 2000);

const unsaved = (d: Doc) => d.dirty || d.saving || d.deleted || d.conflict !== null;

function screenOf(input: QaInput) {
  if (input.crash !== null) return 'error';
  if (input.busy) return 'opening';
  return input.info ? 'project' : 'start';
}

function buildOf({ build }: QaInput) {
  const { running, problem, result } = build;
  const finished = !running && !problem ? result : null;
  const state = running ? 'running' : problem ? 'failed' : !result ? 'idle'
    : result.status === 'success' || result.status === 'cancelled' ? result.status : 'failed';
  const diagnostics = finished ? build.diagnostics : [];
  const count = (severity: string) => diagnostics.filter((d) => d.severity === severity).length;
  return {
    state,
    startedAt: build.startedAt ? new Date(build.startedAt).toISOString() : null,
    durationMs: finished?.durationMs ?? null,
    problem: problem && !running ? short(problem) : null,
    errors: count('error'),
    warnings: count('warning'),
    diagnostics: diagnostics.slice(0, DIAGNOSTICS).map((d) => ({
      severity: d.severity, message: short(d.message), file: d.file, line: d.line,
    })),
    pdfPath: build.pdfPath,
    pdfStale: build.stale,
  };
}

export function snapshot(input: QaInput) {
  const { info, docs, mode, editor } = input;
  const screen = screenOf(input);
  const active = docs.find((d) => d.id === input.activeId);
  const visualShown = screen === 'project' && mode !== 'source' && editor === 'visual'
    && active?.kind === 'text' && /\.(tex|ltx)$/i.test(active.path);
  return {
    schema: 1,
    sequence: input.sequence,
    updatedAt: input.now.toISOString(),
    // the desktop backend replaces the version with its own and adds the process id
    app: { name: 'Litcius TeX', version: input.version, pid: null as number | null, language: input.language },
    screen,
    error: input.crash === null ? null : short(input.crash),
    project: info && {
      id: info.id, name: info.name, path: info.root,
      rootDocument: info.config.rootDocument ?? info.rootCandidates[0] ?? null, trusted: info.trusted,
    },
    editor: {
      mode,
      pane: mode === 'split' ? editor : mode,
      activeFile: active?.path ?? null,
      openFiles: docs.map((d) => ({
        path: d.path, saved: !unsaved(d), error: d.error ? short(d.error) : d.conflict ? 'Conflict with disk' : null,
      })),
      saved: !docs.some(unsaved),
      cursor: active?.kind === 'text' ? { line: input.cursor.line, column: input.cursor.column } : null,
    },
    build: buildOf(input),
    visual: visualShown ? {
      pending: input.renders.filter((r) => r.state === 'pending').length,
      items: input.renders.map((r) => ({
        ...r, source: r.source.slice(0, 120), ...(r.message !== undefined && { message: short(r.message) }),
      })),
    } : null,
    ui: {
      dialog: input.dialog,
      question: input.questions[0] ? short(`${input.questions[0].title}\n${input.questions[0].message}`) : null,
      updateBanner: input.updateBanner,
      toasts: input.toasts.map((toast) => ({ tone: toast.tone, message: short(toast.text) })),
    },
  };
}

export type QaStatus = ReturnType<typeof snapshot>;
