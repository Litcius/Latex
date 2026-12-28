import { expect, it } from 'vitest';
import { snapshot, type QaInput } from '../../src/qa/snapshot';
import { useBuild } from '../../src/state/build';
import { getBuffer, openDocument, useDocuments } from '../../src/state/documents';
import { useGithub } from '../../src/state/github';
import { useProject } from '../../src/state/project';
import { setupProject } from './helpers';

it('describes the project, its files and the last compile, and nothing of the account', async () => {
  await setupProject({ 'main.tex': 'x' });
  useGithub.setState({ auth: { account: { login: 'octo-secret', name: null, avatarUrl: null } } } as never);
  const doc = await openDocument('main.tex');
  getBuffer(doc!.id)!.replaceAll('changed');
  const input = (patch: Partial<QaInput> = {}): QaInput => ({
    sequence: 1, now: new Date(0), version: '1.0.0', language: 'en', crash: null, busy: false,
    info: useProject.getState().info, docs: useDocuments.getState().docs, activeId: doc!.id,
    cursor: { line: 1, column: 2 }, mode: 'split', editor: 'visual', build: useBuild.getState(), dialog: null,
    questions: [], updateBanner: false, toasts: [],
    renders: [{ kind: 'table', line: 3, source: 'y'.repeat(200), state: 'pending', reason: null }],
    ...patch,
  });

  const status = snapshot(input());
  expect(status).toMatchObject({
    schema: 1, screen: 'project', error: null, updatedAt: '1970-01-01T00:00:00.000Z',
    editor: { mode: 'split', pane: 'visual', activeFile: 'main.tex', saved: false, cursor: { line: 1, column: 2 } },
    build: { state: 'idle', startedAt: null, durationMs: null, pdfPath: null },
    visual: { pending: 1 },
  });
  expect(status.visual!.items[0]!.source).toHaveLength(120);
  expect(JSON.stringify(status)).not.toMatch(/octo-secret|github|token/i);

  const failed = snapshot(input({
    mode: 'source',
    build: {
      ...useBuild.getState(), startedAt: 1000,
      result: { status: 'timeout', durationMs: 5 } as never,
      diagnostics: Array.from({ length: 300 }, () => ({
        severity: 'error', message: 'e', file: null, line: null, source: 'latex', hint: null, context: null,
      }) as const),
    },
  }));
  expect(failed.build).toMatchObject({ state: 'failed', errors: 300, durationMs: 5 });
  expect(failed.build.diagnostics).toHaveLength(200);
  expect(failed.visual).toBeNull();
  expect(snapshot(input({ crash: 'boom' }))).toMatchObject({ screen: 'error', error: 'boom', visual: null });
});
