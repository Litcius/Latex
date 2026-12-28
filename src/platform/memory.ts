import { base64ToBytes, bytesToBase64 } from '../lib/base64';
import { basename, dirname, isWithin, joinPath, remapPath } from '../lib/paths';
import { type Backend, BackendError } from './backend';
import { type GithubHandlers, MemoryGithub } from './memoryGithub';
import { pageQa, type Platform } from './platform';
import { memoryImpact, memoryPublication, memorySi, type MemoryImpact } from './memoryImpact';
import { memoryZotero, type MemoryZotero } from './memoryZotero';
import { memoryResearch, type MemoryResearch } from './memoryResearch';
import type {
  BuildConfig, BuildResult, EventName, Events, FileNode, OpArgs, OpName, OpResult,
  ProjectInfo, RecoveryEntry, Snapshot, Toolchain, LayoutMap } from './types';

export function memoryRev(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(16)}-${text.length}`;
}

const defaultConfig: BuildConfig = {
  rootDocument: 'main.tex', engine: 'pdflatex', useLatexmk: true, extraArgs: [], buildDir: 'build',
  timeoutSecs: 120, autoCompile: false, shellEscape: false,
};

type Handlers = { [N in Exclude<OpName, keyof GithubHandlers>]: (args: OpArgs<N>) => OpResult<N> | Promise<OpResult<N>> };

/** In-memory Backend used by unit and component tests. */
export class MemoryBackend implements Backend {
  files = new Map<string, string>();
  dirs = new Set<string>();
  recovery = new Map<string, RecoveryEntry>();
  snapshots: { meta: Snapshot; files: Map<string, string> }[] = [];
  config: BuildConfig = { ...defaultConfig };
  trusted = false;
  calls: { name: OpName; args: unknown }[] = [];
  /** Per-operation hooks that may delay or throw. */
  before: Partial<Record<OpName, (args: unknown) => void | Promise<void>>> = {};
  buildResult: Partial<BuildResult> = {};
  github = new MemoryGithub();
  dois = new Map<string, string>();
  layout: LayoutMap = { reason: 'noBuild', pdfRev: null, files: {}, floats: [] };
  private listeners = new Map<EventName, Set<(p: never) => void>>();

  constructor(files: Record<string, string> = { 'main.tex': '' }) {
    for (const [path, text] of Object.entries(files)) this.put(path, text);
  }

  put(path: string, text: string): void {
    this.files.set(path, text);
    for (let d = dirname(path); d; d = dirname(d)) this.dirs.add(d);
  }

  emit<E extends EventName>(event: E, payload: Events[E]): void {
    this.listeners.get(event)?.forEach((h) => (h as (p: Events[E]) => void)(payload));
  }

  on<E extends EventName>(event: E, handler: (payload: Events[E]) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(handler as (p: never) => void);
    return () => set.delete(handler as (p: never) => void);
  }

  async call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>> {
    this.calls.push({ name, args });
    await this.before[name]?.(args);
    const all = { ...this.handlers, ...this.github.handlers };
    return (all[name] as (a: OpArgs<N>) => OpResult<N> | Promise<OpResult<N>>)(args);
  }

  private info(): ProjectInfo {
    return {
      id: 'mem', root: '/mem/project', name: 'project', trusted: this.trusted, config: this.config,
      rootCandidates: [...this.files.keys()].filter((p) => p.endsWith('.tex')),
    };
  }

  private read(path: string): string {
    const text = this.files.get(path);
    if (text === undefined) throw new BackendError('notFound', `${path} does not exist`);
    return text;
  }

  private tree(dir: string): FileNode {
    const children: FileNode[] = [
      ...[...this.dirs].filter((d) => dirname(d) === dir).map((d) => this.tree(d)),
      ...[...this.files].filter(([p]) => dirname(p) === dir)
        .map(([p, t]): FileNode => ({ path: p, name: basename(p), kind: 'file', size: t.length })),
    ];
    children.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    return { path: dir, name: basename(dir) || 'project', kind: 'dir', size: 0, children };
  }

  /** what the research operations report; no workspace unless a test sets one */
  research: MemoryResearch = {};
  /** what `fsExtractZip` finds in a ZIP, by its path */
  zips = new Map<string, Record<string, string>>();
  impact: MemoryImpact = {};
  zotero: MemoryZotero = {};

  private handlers: Handlers = {
    referenceLookupDoi: ({ doi }) => {
      const bibtex = this.dois.get(doi);
      if (bibtex === undefined) throw new BackendError('notFound', `No record was found for ${doi}.`);
      return { bibtex };
    },
    projectOpen: () => this.info(),
    projectCreate: () => this.info(),
    projectImportZip: () => this.info(),
    projectExportZip: () => ({ fileCount: this.files.size }),
    projectClose: () => null,
    projectRecent: () => [],
    projectSetConfig: ({ config }) => ((this.config = config), this.info()),
    projectSetTrust: ({ trusted }) => ((this.trusted = trusted), this.info()),
    fsTree: () => this.tree(''),
    fsReadText: ({ path }) => {
      const text = this.read(path);
      return { path, text, rev: memoryRev(text), encoding: 'utf-8' };
    },
    fsReadBinary: ({ path }) => {
      const text = this.read(path);
      return { base64: bytesToBase64(new TextEncoder().encode(text)), rev: memoryRev(text) };
    },
    fsWriteText: ({ path, text, baseRev }) => {
      const current = this.files.get(path);
      const currentRev = current === undefined ? null : memoryRev(current);
      if (currentRev !== baseRev) throw new BackendError('conflict', `${path} changed on disk`);
      this.put(path, text);
      return { rev: memoryRev(text) };
    },
    fsWriteBinary: ({ path, base64, overwrite }) => {
      if (!overwrite && this.files.has(path)) throw new BackendError('exists', `${path} already exists`);
      const text = new TextDecoder().decode(base64ToBytes(base64));
      this.put(path, text);
      return { rev: memoryRev(text) };
    },
    fsExtractZip: ({ path, dir }) => {
      const found = Object.entries(this.zips.get(path) ?? {});
      if (!found.length) throw new BackendError('invalidInput', 'the archive holds no files');
      const folder = joinPath(dir, basename(path).replace(/\.zip$/i, ''));
      const paths = found.map(([name, text]) => (this.put(joinPath(folder, name), text), joinPath(folder, name)));
      return { paths, main: paths.find((p) => p.endsWith('.tex')) ?? null };
    },
    fsCreateDir: ({ path }) => (this.dirs.add(path), null),
    fsDelete: ({ path }) => {
      for (const p of [...this.files.keys()]) if (isWithin(p, path)) this.files.delete(p);
      for (const d of [...this.dirs]) if (isWithin(d, path)) this.dirs.delete(d);
      return null;
    },
    fsDuplicate: ({ path }) => {
      const copy = joinPath(dirname(path), `copy of ${basename(path)}`);
      this.put(copy, this.read(path));
      return { path: copy };
    },
    fsRename: ({ from, to }) => {
      if (this.files.has(to) || this.dirs.has(to)) throw new BackendError('exists', `${to} already exists`);
      for (const [p, t] of [...this.files]) {
        if (!isWithin(p, from)) continue;
        this.files.delete(p);
        this.put(remapPath(p, from, to), t);
      }
      for (const d of [...this.dirs]) {
        if (!isWithin(d, from)) continue;
        this.dirs.delete(d);
        this.dirs.add(remapPath(d, from, to));
      }
      return null;
    },
    searchProject: ({ query }) => {
      const hits = [...this.files].flatMap(([path, text]) =>
        text.split('\n').flatMap((line, i) => {
          const at = line.indexOf(query);
          return at < 0 ? [] : [{ path, line: i + 1, column: at + 1, length: query.length, preview: line }];
        }));
      return { hits, truncated: false };
    },
    snapshotCreate: ({ label }) => {
      const meta: Snapshot = {
        id: `s${this.snapshots.length + 1}`, createdAt: new Date(0).toISOString(), label,
        reason: 'manual', fileCount: this.files.size,
      };
      this.snapshots.push({ meta, files: new Map(this.files) });
      return meta;
    },
    snapshotList: () => this.snapshots.map((s) => s.meta),
    snapshotReadFile: ({ id, path }) => ({ text: this.snapshots.find((s) => s.meta.id === id)?.files.get(path) ?? '' }),
    snapshotFiles: ({ id }) => [...(this.snapshots.find((s) => s.meta.id === id)?.files.keys() ?? [])],
    snapshotRestore: ({ id }) => {
      const snapshot = this.snapshots.find((s) => s.meta.id === id);
      if (snapshot) this.files = new Map(snapshot.files);
      return null;
    },
    recoverySave: ({ path, text, baseRev }) => {
      const disk = this.files.get(path);
      this.recovery.set(path, {
        path, text, baseRev, savedAt: new Date(0).toISOString(), diskRev: disk === undefined ? null : memoryRev(disk),
      });
      return null;
    },
    recoveryList: () => [...this.recovery.values()],
    recoveryDiscard: ({ path }) => (this.recovery.delete(path), null),
    toolchainDetect: (): Toolchain => ({ tools: [], distribution: null }),
    toolchainChoose: ({ dir }): Toolchain => ({ tools: [], distribution: null, chosen: dir }),
    buildReadAux: () => ({ text: '' }),
    buildRun: (): BuildResult => ({
      buildId: 'b1', status: 'success', durationMs: 5, pdfAvailable: false, pdfRev: null,
      diagnostics: [], log: '', command: 'latexmk', document: null, ...this.buildResult,
    }),
    buildCancel: () => null,
    renderSnippet: () => {
      throw new BackendError('toolMissing', 'pdflatex was not found');
    },
    buildReadPdf: () => {
      throw new BackendError('notFound', 'No PDF yet');
    },
    buildExportPdf: () => null,
    reportSave: () => null,
    buildClean: () => null,
    buildStandalone: () => ({ base64: btoa('%PDF-1.4'), log: '' }),
    synctexForward: () => [],
    synctexInverse: () => null,
    layoutMap: () => this.layout,
    layoutLines: ({ spans }) => spans.map(() => []),
    ...memoryResearch(() => this.research), ...memoryImpact(() => this.impact), ...memorySi(), ...memoryPublication(), ...memoryZotero(() => this.zotero),
  };
}

export function createMemoryPlatform(backend = new MemoryBackend()): Platform {
  return {
    kind: 'memory',
    qa: pageQa,
    backend,
    dialogs: {
      pickDirectory: async () => '/mem',
      pickFile: async () => '/mem/project.zip',
      saveFile: async (_t, name) => `/mem/${name}`,
    },
    onCloseRequested: () => () => undefined,
  };
}
