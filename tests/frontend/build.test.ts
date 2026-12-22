import { beforeEach, describe, expect, it } from 'vitest';
import { BackendError } from '../../src/platform/backend';
import type { MemoryBackend } from '../../src/platform/memory';
import { compile, useBuild } from '../../src/state/build';
import { findDoc, getBuffer, openDocument } from '../../src/state/documents';
import { useUi } from '../../src/state/ui';
import { setupProject } from './helpers';

let backend: MemoryBackend;

beforeEach(async () => {
  backend = await setupProject({ 'main.tex': 'x' });
  await openDocument('main.tex');
});

const withPdf = () => {
  backend.buildResult = { status: 'success', pdfAvailable: true };
  backend.before.buildReadPdf = () => undefined;
  const original = backend.call.bind(backend);
  backend.call = ((name, args) =>
    name === 'buildReadPdf' ? Promise.resolve({ base64: btoa('%PDF'), rev: '1' }) : original(name, args)) as typeof backend.call;
};

describe('compile', () => {
  it('saves before building', async () => {
    getBuffer(findDoc('main.tex')!.id)!.replaceAll('new');
    await compile();
    const order = backend.calls.map((c) => c.name).filter((n) => n === 'fsWriteText' || n === 'buildRun');
    expect(order).toEqual(['fsWriteText', 'buildRun']);
  });

  it('does not build when saving fails', async () => {
    backend.before.fsWriteText = () => {
      throw new BackendError('io', 'nope');
    };
    getBuffer(findDoc('main.tex')!.id)!.replaceAll('new');
    expect(await compile()).toBeNull();
    expect(backend.calls.some((c) => c.name === 'buildRun')).toBe(false);
    expect(useBuild.getState().running).toBe(false);
  });

  it('keeps the last PDF and marks it stale after a failure', async () => {
    withPdf();
    await compile();
    expect(useBuild.getState()).toMatchObject({ stale: false, pdf: { rev: '1' } });
    backend.buildResult = {
      status: 'failed', pdfAvailable: false,
      diagnostics: [{ severity: 'error', message: 'Undefined control sequence', file: 'main.tex', line: 1, source: 'latex', hint: null, context: null }],
    };
    await compile();
    expect(useBuild.getState()).toMatchObject({ stale: true, pdf: { rev: '1' } });
    expect(useUi.getState()).toMatchObject({ bottom: true, bottomView: 'problems' });
  });

  it('keeps saying why a build never ran, until the next one', async () => {
    backend.before.buildRun = () => {
      throw new BackendError('io', 'the engine could not start');
    };
    await compile();
    useUi.setState({ toasts: [] }); // the message has gone
    expect(useBuild.getState().problem).toContain('the engine could not start');
    delete backend.before.buildRun;
    await compile();
    expect(useBuild.getState().problem).toBeNull();
  });

  it('opens the toolchain dialog when TeX is missing', async () => {
    backend.before.buildRun = () => {
      throw new BackendError('toolMissing', 'latexmk not found');
    };
    await compile();
    expect(useUi.getState().dialog).toBe('toolchain');
  });
});
