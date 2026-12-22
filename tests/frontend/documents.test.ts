import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError } from '../../src/platform/backend';
import type { MemoryBackend } from '../../src/platform/memory';
import {
  deletePath, findDoc, flushAll, getBuffer, handleFsChanged, loadRecovery, openDocument, renamePath,
  raiseConflict, reopenClosed, closeDocument, resolveConflict, resolveRecovery, saveDocument, useDocuments,
} from '../../src/state/documents';
import { useSettings } from '../../src/state/settings';
import { deferred, setupProject } from './helpers';

let backend: MemoryBackend;
const writes = () => backend.calls.filter((c) => c.name === 'fsWriteText');
const edit = (path: string, text: string) => getBuffer(findDoc(path)!.id)!.replaceAll(text);
const doc = (path: string) => findDoc(path)!;

beforeEach(async () => {
  vi.useFakeTimers();
  backend = await setupProject({ 'main.tex': 'one\r\ntwo\r\n', 'ch/a.tex': 'a' });
  await openDocument('main.tex');
});
afterEach(() => vi.useRealTimers());

describe('saving', () => {
  it('autosaves after the delay and keeps CRLF', async () => {
    edit('main.tex', 'one\r\nthree\r\n');
    expect(doc('main.tex').dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(useSettings.getState().autosaveDelayMs + 10);
    expect(backend.files.get('main.tex')).toBe('one\r\nthree\r\n');
    expect(doc('main.tex').dirty).toBe(false);
  });

  it('serializes overlapping saves of one file', async () => {
    useSettings.setState({ autosave: false });
    const gate = deferred();
    let running = 0;
    let peak = 0;
    backend.before.fsWriteText = async () => {
      peak = Math.max(peak, ++running);
      await gate.promise;
      running--;
    };
    const id = doc('main.tex').id;
    edit('main.tex', 'first');
    const a = saveDocument(id);
    await vi.advanceTimersByTimeAsync(0);
    edit('main.tex', 'second');
    const b = saveDocument(id);
    gate.resolve();
    expect(await a).toBe(false); // edited while writing, so not clean yet
    expect(await b).toBe(true);
    expect(peak).toBe(1);
    expect(backend.files.get('main.tex')).toBe('second');
    expect(writes()).toHaveLength(2);
  });

  it('keeps the buffer and stays dirty when a save fails', async () => {
    backend.before.fsWriteText = () => {
      throw new BackendError('io', 'disk full');
    };
    edit('main.tex', 'precious');
    expect(await saveDocument(doc('main.tex').id)).toBe(false);
    await vi.advanceTimersByTimeAsync(5);
    expect(doc('main.tex')).toMatchObject({ dirty: true, saving: false, error: 'disk full' });
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe('precious');
    expect(backend.recovery.get('main.tex')?.text).toBe('precious');
    expect(await flushAll()).toBe(false);
  });

  it('writes a recovery copy about a second after typing and discards it after saving', async () => {
    useSettings.setState({ autosave: false });
    edit('main.tex', 'draft');
    await vi.advanceTimersByTimeAsync(1100);
    expect(backend.recovery.get('main.tex')?.text).toBe('draft');
    await saveDocument(doc('main.tex').id);
    expect(backend.recovery.size).toBe(0);
  });
});

describe('external changes', () => {
  it('reloads a clean buffer silently', async () => {
    backend.put('main.tex', 'from outside');
    await handleFsChanged(['main.tex']);
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe('from outside');
    expect(doc('main.tex')).toMatchObject({ dirty: false, conflict: null });
  });

  it('raises a conflict for a dirty buffer and never overwrites', async () => {
    edit('main.tex', 'mine');
    backend.put('main.tex', 'theirs');
    await handleFsChanged(['main.tex']);
    expect(doc('main.tex').conflict?.diskText).toBe('theirs');
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.files.get('main.tex')).toBe('theirs');
    expect(await saveDocument(doc('main.tex').id)).toBe(false);
  });

  it('detects a conflict when the save itself is rejected', async () => {
    edit('main.tex', 'mine');
    backend.put('main.tex', 'theirs');
    expect(await saveDocument(doc('main.tex').id)).toBe(false);
    expect(doc('main.tex').conflict?.diskText).toBe('theirs');
  });

  it.each([
    ['mine', 'mine'], ['disk', 'theirs'], ['merged', 'both'],
  ] as const)('resolves with %s', async (choice, expected) => {
    edit('main.tex', 'mine');
    backend.put('main.tex', 'theirs');
    await handleFsChanged(['main.tex']);
    await resolveConflict(doc('main.tex').id, choice, 'both');
    expect(backend.files.get('main.tex')).toBe(expected);
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe(expected);
    expect(doc('main.tex')).toMatchObject({ dirty: false, conflict: null });
  });

  it('does not recreate a deleted file unless asked to save', async () => {
    backend.files.delete('main.tex');
    await handleFsChanged(['main.tex']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.files.has('main.tex')).toBe(false);
    expect(await saveDocument(doc('main.tex').id, { explicit: true })).toBe(true);
    expect(backend.files.get('main.tex')).toBe('one\r\ntwo\r\n');
  });
});

describe('recovery', () => {
  it('offers differing copies only, and restoring makes the buffer dirty', async () => {
    useSettings.setState({ autosave: false });
    await backend.call('recoverySave', { projectId: 'mem', path: 'main.tex', text: 'lost work', baseRev: 'x' });
    await backend.call('recoverySave', { projectId: 'mem', path: 'ch/a.tex', text: 'a', baseRev: 'y' });
    await loadRecovery();
    expect(useDocuments.getState().recovery.map((r) => r.path)).toEqual(['main.tex']);
    expect(backend.recovery.has('ch/a.tex')).toBe(false);
    await resolveRecovery(useDocuments.getState().recovery[0]!, 'restore');
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe('lost work');
    expect(doc('main.tex').dirty).toBe(true);
    expect(backend.recovery.has('main.tex')).toBe(true);
  });

  it('discards on request', async () => {
    await backend.call('recoverySave', { projectId: 'mem', path: 'main.tex', text: 'old', baseRev: null });
    await loadRecovery();
    await resolveRecovery(useDocuments.getState().recovery[0]!, 'discard');
    expect(backend.recovery.size).toBe(0);
    expect(doc('main.tex').dirty).toBe(false);
  });
});

describe('tabs and files', () => {
  it('keeps tabs consistent through rename and delete', async () => {
    await openDocument('ch/a.tex');
    edit('ch/a.tex', 'changed');
    await renamePath('ch', 'chapters');
    expect(useDocuments.getState().docs.map((d) => d.path)).toEqual(['main.tex', 'chapters/a.tex']);
    expect(backend.files.get('chapters/a.tex')).toBe('changed');
    expect(backend.files.has('ch/a.tex')).toBe(false);
    edit('chapters/a.tex', 'again');
    await deletePath('chapters');
    await vi.advanceTimersByTimeAsync(5000);
    expect(useDocuments.getState().docs.map((d) => d.path)).toEqual(['main.tex']);
    expect(backend.files.has('chapters/a.tex')).toBe(false);
  });

  it('opens a file once and reopens a closed tab', async () => {
    const [a, b] = await Promise.all([openDocument('ch/a.tex'), openDocument('ch/a.tex')]);
    expect(a!.id).toBe(b!.id);
    closeDocument(a!.id);
    await reopenClosed();
    expect(findDoc('ch/a.tex')).toBeDefined();
  });
});

describe('external changes around our own save', () => {
  const autosaved = async (text: string) => {
    edit('main.tex', text);
    await vi.advanceTimersByTimeAsync(useSettings.getState().autosaveDelayMs);
    expect(backend.files.get('main.tex')).toBe(text);
  };
  const external = (path: string, text: string) => {
    backend.put(path, text);
    return handleFsChanged([path]);
  };

  it.each([0, 50, 500, 2000])('reloads a clean buffer %i ms after an autosave', async (delay) => {
    await autosaved('ours');
    await vi.advanceTimersByTimeAsync(delay);
    await external('main.tex', 'theirs');
    await vi.advanceTimersByTimeAsync(5000);
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe('theirs');
    expect(backend.files.get('main.tex')).toBe('theirs');
    expect(doc('main.tex')).toMatchObject({ dirty: false, conflict: null });
  });

  it.each([0, 50, 500, 2000])('asks about a dirty buffer %i ms after an autosave and writes nothing', async (delay) => {
    await autosaved('ours');
    await vi.advanceTimersByTimeAsync(delay);
    edit('main.tex', 'ours, typing');
    await external('main.tex', 'theirs');
    await vi.advanceTimersByTimeAsync(5000);
    expect(doc('main.tex').conflict?.diskText).toBe('theirs');
    expect(backend.files.get('main.tex')).toBe('theirs');
  });

  it('notices a change that lands before our save has returned', async () => {
    const call = backend.call.bind(backend);
    const gate = deferred();
    vi.spyOn(backend, 'call').mockImplementationOnce(async (name, args) => {
      const result = await call(name, args);
      await gate.promise;
      return result;
    });
    edit('main.tex', 'ours');
    const saving = saveDocument(doc('main.tex').id);
    await vi.advanceTimersByTimeAsync(0);
    const seen = external('main.tex', 'theirs');
    gate.resolve();
    await Promise.all([saving, seen]);
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe('theirs');
    expect(backend.files.get('main.tex')).toBe('theirs');
  });

  it.each([false, true])('turns input made against replaced text into a conflict (buffer dirty: %s)', async (dirty) => {
    backend.put('main.tex', 'theirs');
    await handleFsChanged(['main.tex']);
    if (dirty) edit('main.tex', 'theirs, edited');
    await raiseConflict(doc('main.tex').id, 'mine');
    await vi.advanceTimersByTimeAsync(5000);
    expect(getBuffer(doc('main.tex').id)!.getText()).toBe('mine');
    expect(doc('main.tex').conflict?.diskText).toBe('theirs');
    expect(backend.files.get('main.tex')).toBe('theirs');
    expect(backend.recovery.get('main.tex')?.text).toBe('mine');
  });

  it('notices a change to a file that is still being opened', async () => {
    const call = backend.call.bind(backend);
    const gate = deferred();
    vi.spyOn(backend, 'call').mockImplementationOnce(async (name, args) => {
      const result = await call(name, args);
      await gate.promise; // the old content is on its way
      return result;
    });
    const opening = openDocument('ch/a.tex');
    await vi.advanceTimersByTimeAsync(0);
    const seen = external('ch/a.tex', 'newer');
    gate.resolve();
    await Promise.all([opening, seen]);
    expect(getBuffer(doc('ch/a.tex').id)!.getText()).toBe('newer');
  });
});
