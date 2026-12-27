import { create } from 'zustand';
import { errorCode, errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { Encoding, RecoveryEntry, Rev } from '../platform/types';
import { createKeyedDebounce } from '../lib/keyedDebounce';
import { type FileKind, fileKind, isWithin } from '../lib/paths';
import { createSerialQueue } from '../lib/serialQueue';
import { type BufferFactory, createMemoryBuffer, type TextBuffer } from './buffers';
import { useSettings } from './settings';
import { t } from '../i18n';

export interface Doc {
  id: number;
  path: string;
  kind: FileKind;
  rev: Rev | null;
  encoding: Encoding;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  conflict: { diskText: string; diskRev: Rev } | null;
  /** The file disappeared from disk; only an explicit save recreates it. */
  deleted: boolean;
  suspended: boolean;
  /** Increments (debounced) when content changes, so derived views refresh. */
  tick: number;
}

interface DocumentsState {
  docs: Doc[];
  activeId: number | null;
  closed: string[];
  recovery: RecoveryEntry[];
}

export const useDocuments = create<DocumentsState>()(() => ({ docs: [], activeId: null, closed: [], recovery: [] }));

const RECOVERY_DELAY = 1000;

interface Entry { buffer: TextBuffer; savedVersion: number; off: () => void }

export const entries = new Map<number, Entry>();
export const queue = createSerialQueue<number>();
export const autosave = createKeyedDebounce<number>();
export const recoveryTimer = createKeyedDebounce<number>();
const tickTimer = createKeyedDebounce<number>();
const opening = new Map<string, Promise<Doc | null>>();
let factory: BufferFactory = createMemoryBuffer;
export let projectId = '';
let nextId = 1;
type SavedListener = (path: string, explicit: boolean) => void;
const savedListeners = new Set<SavedListener>();

export function setBufferFactory(f: BufferFactory): void {
  factory = f;
}

export function onDocumentSaved(listener: SavedListener): () => void {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

/**
 * Views read buffers while they draw and while they unmount. So the store first drops a
 * document, React redraws (in a microtask), and only a later task disposes its buffer.
 */
function retire(retired: readonly Entry[]): void {
  for (const e of retired) e.off();
  if (retired.length) setTimeout(() => retired.forEach((e) => e.buffer.dispose()));
}

/** Drops every document without saving and binds the store to a project. */
export function resetDocuments(id: string): void {
  autosave.clear();
  recoveryTimer.clear();
  tickTimer.clear();
  const retired = [...entries.values()];
  entries.clear();
  opening.clear();
  projectId = id;
  useDocuments.setState({ docs: [], activeId: null, closed: [], recovery: [] });
  retire(retired);
}

export const getDoc = (id: number | null): Doc | undefined => useDocuments.getState().docs.find((d) => d.id === id);
export const findDoc = (path: string): Doc | undefined => useDocuments.getState().docs.find((d) => d.path === path);
export const activeDoc = (): Doc | undefined => getDoc(useDocuments.getState().activeId);
export const getBuffer = (id: number): TextBuffer | undefined => entries.get(id)?.buffer;
export const docOfBuffer = (buffer: TextBuffer): Doc | undefined => {
  for (const [id, e] of entries) if (e.buffer === buffer) return getDoc(id);
  return undefined;
};
export const hasUnsaved = (): boolean => useDocuments.getState().docs.some((d) => d.dirty);

export function patch(id: number, changes: Partial<Doc>): void {
  useDocuments.setState((s) => ({ docs: s.docs.map((d) => (d.id === id ? { ...d, ...changes } : d)) }));
}

const pendingRecovery = (path: string): boolean => useDocuments.getState().recovery.some((r) => r.path === path);

export function scheduleAutosave(id: number): void {
  const { autosave: enabled, autosaveDelayMs } = useSettings.getState();
  const doc = getDoc(id);
  if (!enabled || !doc || !doc.dirty || doc.conflict || doc.deleted || pendingRecovery(doc.path)) return;
  autosave.schedule(id, autosaveDelayMs, () => void saveDocument(id));
}

function handleChange(id: number): void {
  const entry = entries.get(id);
  const doc = getDoc(id);
  if (!entry || !doc) return;
  const dirty = entry.buffer.version() !== entry.savedVersion;
  if (dirty !== doc.dirty) patch(id, { dirty });
  tickTimer.schedule(id, 250, () => patch(id, { tick: (getDoc(id)?.tick ?? 0) + 1 }));
  if (dirty) {
    recoveryTimer.ensure(id, RECOVERY_DELAY, () => void saveRecovery(id));
    scheduleAutosave(id);
  } else {
    autosave.cancel(id);
    recoveryTimer.cancel(id);
    void discardRecovery(id);
  }
}

export function saveRecovery(id: number): Promise<void> {
  return queue.run(id, async () => {
    const doc = getDoc(id);
    const entry = entries.get(id);
    if (!doc?.dirty || !entry || doc.suspended || pendingRecovery(doc.path)) return;
    try {
      await backend().call('recoverySave', {
        projectId, path: doc.path, text: entry.buffer.getText(), baseRev: doc.rev,
      });
    } catch (e) {
      patch(id, { error: t('Recovery copy failed: {error}', { error: errorMessage(e) }) });
    }
  });
}

function discardRecovery(id: number): Promise<void> {
  return queue.run(id, async () => {
    const doc = getDoc(id);
    if (!doc || doc.dirty || pendingRecovery(doc.path)) return;
    await backend().call('recoveryDiscard', { projectId, path: doc.path }).catch(() => undefined);
  });
}

export function addDoc(path: string, kind: FileKind, text: string | null, rev: Rev | null, encoding: Encoding): Doc {
  const id = nextId++;
  const doc: Doc = {
    id, path, kind, rev, encoding, dirty: false, saving: false, error: null, conflict: null,
    deleted: false, suspended: false, tick: 0,
  };
  if (text !== null) {
    const buffer = factory(text, path);
    entries.set(id, { buffer, savedVersion: buffer.version(), off: buffer.onChange(() => handleChange(id)) });
  }
  useDocuments.setState((s) => ({ docs: [...s.docs, doc] }));
  return doc;
}

export const activate = (id: number): void => useDocuments.setState({ activeId: id });

/** Opens `path` in a tab. Rejects with a BackendError when it cannot be read. */
export async function openDocument(path: string, options: { activate?: boolean } = {}): Promise<Doc | null> {
  const show = options.activate !== false;
  let pending = opening.get(path);
  const existing = findDoc(path);
  if (!pending && !existing) {
    const project = projectId;
    pending = (async () => {
      const kind = fileKind(path);
      if (kind !== 'text') return addDoc(path, kind, null, null, 'utf-8');
      const file = await backend().call('fsReadText', { projectId, path });
      if (project !== projectId) return null;
      return addDoc(path, kind, file.text, file.rev, file.encoding);
    })().finally(() => opening.delete(path));
    opening.set(path, pending);
  }
  const doc = existing ?? (await pending) ?? null;
  if (doc && show) activate(doc.id);
  return doc;
}

/** Saves one document; concurrent calls run in order. False means the buffer is still unsaved. */
export function saveDocument(id: number, options: { explicit?: boolean } = {}): Promise<boolean> {
  return queue.run(id, async () => {
    const doc = getDoc(id);
    const entry = entries.get(id);
    if (!doc || !entry) return true;
    if (doc.conflict || doc.suspended) return false;
    if (!doc.dirty) return true;
    if (doc.deleted && !options.explicit) return false;
    autosave.cancel(id);
    const text = entry.buffer.getText();
    const version = entry.buffer.version();
    patch(id, { saving: true });
    try {
      const { rev } = await backend().call('fsWriteText', {
        projectId, path: doc.path, text, baseRev: doc.deleted ? null : doc.rev, encoding: doc.encoding,
      });
      entry.savedVersion = version;
      const dirty = entry.buffer.version() !== version;
      patch(id, { rev, dirty, saving: false, error: null, deleted: false });
      if (!dirty && !pendingRecovery(doc.path)) {
        recoveryTimer.cancel(id);
        await backend().call('recoveryDiscard', { projectId, path: doc.path }).catch(() => undefined);
      } else {
        scheduleAutosave(id);
      }
      savedListeners.forEach((l) => l(doc.path, options.explicit === true));
      return !dirty;
    } catch (e) {
      patch(id, { saving: false });
      if (errorCode(e) === 'conflict') {
        await checkDisk(id);
        return !getDoc(id)?.dirty;
      }
      patch(id, { error: errorMessage(e) });
      void saveRecovery(id);
      return false;
    }
  });
}

export async function saveAll(): Promise<boolean> {
  const results = await Promise.all(
    useDocuments.getState().docs.filter((d) => d.dirty).map((d) => saveDocument(d.id)),
  );
  return results.every(Boolean);
}

/** Saves everything, keeping recovery copies of whatever could not be saved. */
export async function flushAll(): Promise<boolean> {
  const ok = await saveAll();
  await Promise.all(useDocuments.getState().docs.filter((d) => d.dirty).map((d) => saveRecovery(d.id)));
  return ok && !hasUnsaved();
}

function adoptDiskText(id: number, text: string, rev: Rev): void {
  const entry = entries.get(id);
  if (!entry) return;
  const before = entry.savedVersion;
  entry.savedVersion = -1;
  patch(id, { rev, conflict: null, deleted: false, error: null });
  entry.buffer.replaceAll(text);
  entry.savedVersion = entry.buffer.version();
  if (before !== entry.savedVersion) patch(id, { dirty: false });
  autosave.cancel(id);
  recoveryTimer.cancel(id);
}

/** Compares a buffer with the file on disk. Must run inside the document's queue. */
async function checkDisk(id: number): Promise<void> {
  const doc = getDoc(id);
  const entry = entries.get(id);
  if (!doc || !entry) return;
  let file;
  try {
    file = await backend().call('fsReadText', { projectId, path: doc.path });
  } catch (e) {
    if (errorCode(e) === 'notFound') {
      entry.savedVersion = -1;
      autosave.cancel(id);
      patch(id, { deleted: true, dirty: true, conflict: null });
      void saveRecovery(id);
    } else {
      patch(id, { error: errorMessage(e) });
    }
    return;
  }
  const current = getDoc(id);
  if (!current) return;
  if (file.rev === current.rev && !current.deleted) {
    if (current.conflict) patch(id, { conflict: null });
    return;
  }
  if (file.text === entry.buffer.getText() || !current.dirty) {
    adoptDiskText(id, file.text, file.rev);
    void discardRecovery(id);
  } else {
    autosave.cancel(id);
    patch(id, { conflict: { diskText: file.text, diskRev: file.rev }, deleted: false });
  }
}

export async function handleFsChanged(paths: string[]): Promise<void> {
  const affected = useDocuments.getState().docs.filter(
    (d) => paths.length === 0 || paths.some((p) => isWithin(d.path, p)),
  );
  // a file still being read may arrive with the content from before this change
  const late = [...opening]
    .filter(([path]) => paths.length === 0 || paths.some((p) => isWithin(path, p)))
    .map(([, pending]) => pending.then(
      (d) => (d?.kind === 'text' ? queue.run(d.id, () => checkDisk(d.id)) : undefined),
      () => undefined,
    ));
  await Promise.all(late.concat(affected.map((d) => {
    if (d.kind !== 'text') {
      patch(d.id, { tick: d.tick + 1 });
      return Promise.resolve();
    }
    return queue.run(d.id, () => checkDisk(d.id));
  })));
}

/**
 * Input that was made against text which has since been replaced from outside: `mine` (the old text
 * with that input) goes into the buffer and the current text becomes the other side of a conflict,
 * so that neither is lost and nothing is written until the user has chosen.
 */
export async function raiseConflict(id: number, mine: string): Promise<void> {
  const doc = getDoc(id);
  const entry = entries.get(id);
  if (!doc || !entry || entry.buffer.getText() === mine) return;
  const show = (theirs: { diskText: string; diskRev: Rev } | null) => {
    // before the buffer changes, so that no autosave is scheduled for it
    if (theirs) patch(id, { conflict: theirs, deleted: false });
    autosave.cancel(id);
    entry.buffer.replaceAll(mine);
  };
  if (doc.conflict) return show(null);
  // a clean buffer is the disk text
  if (!doc.dirty && doc.rev !== null) return show({ diskText: entry.buffer.getText(), diskRev: doc.rev });
  autosave.cancel(id);
  await queue.run(id, async () => {
    const file = await backend().call('fsReadText', { projectId, path: doc.path });
    show({ diskText: file.text, diskRev: file.rev });
  });
}

export async function resolveConflict(id: number, choice: 'mine' | 'disk' | 'merged', merged = ''): Promise<void> {
  const doc = getDoc(id);
  const entry = entries.get(id);
  if (!doc?.conflict || !entry) return;
  const { diskText, diskRev } = doc.conflict;
  if (choice === 'disk') {
    adoptDiskText(id, diskText, diskRev);
    await discardRecovery(id);
    return;
  }
  if (choice === 'merged') entry.buffer.replaceAll(merged);
  entry.savedVersion = -1;
  patch(id, { rev: diskRev, conflict: null, dirty: true });
  await saveDocument(id, { explicit: true });
}

/** Closes a tab, discarding unsaved content. UI code should ask first. */
export function closeDocument(id: number): void {
  const doc = getDoc(id);
  if (!doc) return;
  autosave.cancel(id);
  recoveryTimer.cancel(id);
  tickTimer.cancel(id);
  const entry = entries.get(id);
  entries.delete(id);
  useDocuments.setState((s) => {
    const index = s.docs.findIndex((d) => d.id === id);
    const docs = s.docs.filter((d) => d.id !== id);
    const activeId = s.activeId === id ? (docs[Math.min(index, docs.length - 1)]?.id ?? null) : s.activeId;
    return { docs, activeId, closed: [...s.closed.filter((p) => p !== doc.path), doc.path].slice(-20) };
  });
  if (entry) retire([entry]);
}

export async function discardAndClose(id: number): Promise<void> {
  const doc = getDoc(id);
  if (!doc) return;
  closeDocument(id);
  await queue.idle(id);
  await backend().call('recoveryDiscard', { projectId, path: doc.path }).catch(() => undefined);
}

export async function reopenClosed(): Promise<void> {
  const { closed } = useDocuments.getState();
  const path = closed[closed.length - 1];
  if (!path) return;
  useDocuments.setState({ closed: closed.slice(0, -1) });
  await openDocument(path);
}

export function moveTab(id: number, beforeId: number | null): void {
  useDocuments.setState((s) => {
    const moving = s.docs.find((d) => d.id === id);
    if (!moving || id === beforeId) return s;
    const rest = s.docs.filter((d) => d !== moving);
    const at = beforeId === null ? rest.length : rest.findIndex((d) => d.id === beforeId);
    rest.splice(at < 0 ? rest.length : at, 0, moving);
    return { docs: rest };
  });
}
