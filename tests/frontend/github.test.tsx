import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The diff editor and PDF.js need a real browser.
vi.mock('../../src/ui/DiffView', () => ({ DiffView: () => null }));
vi.mock('../../src/features/pdf', () => ({ exportPdf: vi.fn(), PdfView: () => null }));

import { commandList } from '../../src/commands/registry';
import { Account } from '../../src/features/github';
import { ConflictDialog, ConnectDialog, SyncStatusItem } from '../../src/features/github/project';
import { NewProjectDialog } from '../../src/features/welcome/ProjectDialogs';
import { BackendError, isAuthRequired } from '../../src/platform/backend';
import type { MemoryBackend } from '../../src/platform/memory';
import { findDoc, getBuffer, openDocument } from '../../src/state/documents';
import { cancelSignIn, useGithub } from '../../src/state/github';
import { loadSync, startSyncSession, useSync } from '../../src/state/sync';
import { setupProject } from './helpers';

let backend: MemoryBackend;
let stop: () => void;
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const notified = () => backend.calls.filter((c) => c.name === 'syncNotifySaved').map((c) => (c.args as { manual: boolean }).manual);
const run = async (id: string) => {
  commandList.find((c) => c.id === id)!.run();
  await settle();
};

async function start(connected = false): Promise<void> {
  backend = await setupProject({ 'main.tex': 'one' });
  if (connected) {
    backend.github.auth.account = { login: 'octo', avatarUrl: null, persistent: true };
    backend.github.status = { ...backend.github.status, state: 'idle', repoUrl: 'https://github.com/octo/p' };
  }
  stop = startSyncSession();
  await loadSync();
  await settle();
}

beforeEach(() => useGithub.setState({ auth: null, signIn: { step: 'idle' } }));
afterEach(() => {
  cancelSignIn();
  stop?.();
});

describe('sign-in', () => {
  it('shows the code, then the account and says when the login will not persist', async () => {
    await start();
    render(<Account />);
    backend.github.deviceState = 'pending';
    await userEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }));
    expect(screen.getByLabelText('Sign-in code').textContent).toBe('ABCD-1234');
    expect(screen.getByTestId('countdown').textContent).toMatch(/^1[45]:\d\d$/);
    backend.github.handlers.githubDevicePoll = () => {
      backend.github.auth.account = { login: 'octo', avatarUrl: null, persistent: false };
      return { state: 'authorized' };
    };
    expect(await screen.findByText('octo', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('sign in again');
  });

  it.each(['expired', 'denied'] as const)('explains a %s code and allows another try', async (state) => {
    await start();
    backend.github.deviceState = state;
    render(<Account />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' }));
    expect((await screen.findByRole('alert', {}, { timeout: 3000 })).textContent).toContain(state === 'expired' ? 'expired' : 'denied');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('accepts a token without keeping it', async () => {
    await start();
    render(<Account />);
    await userEvent.type(screen.getByLabelText('Personal access token'), 'nonsense{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('rejected');
    await userEvent.clear(screen.getByLabelText('Personal access token'));
    await userEvent.type(screen.getByLabelText('Personal access token'), 'ghp_x{Enter}');
    expect(await screen.findByText('octo')).toBeTruthy();
    expect(JSON.stringify([useGithub.getState(), { ...localStorage }])).not.toContain('ghp_x');
  });

  it('recognizes a refusal for missing sign-in', () => {
    expect(isAuthRequired(new BackendError('invalidInput', 'x', { reason: 'authRequired' }))).toBe(true);
    expect(isAuthRequired(new BackendError('invalidInput', 'x'))).toBe(false);
  });
});

describe('saving', () => {
  it('asks to upload at once on Ctrl+S, also for a file already saved, and groups other writes', async () => {
    await start(true);
    await openDocument('main.tex');
    getBuffer(findDoc('main.tex')!.id)!.replaceAll('two');
    await run('file.save');
    expect(notified()).toEqual([false, true]);
    backend.calls.length = 0;
    await run('file.save');
    expect(notified()).toEqual([true]);
    backend.calls.length = 0;
    await backend.call('fsCreateDir', { projectId: 'mem', path: 'figures' });
    expect(notified()).toEqual([false]);
  });

  it('stays silent for a project that is not connected', async () => {
    await start();
    await openDocument('main.tex');
    await run('file.save');
    expect(notified()).toEqual([]);
  });
});

describe('connecting', () => {
  it('offers no repository while signed out', async () => {
    await start();
    render(<NewProjectDialog />);
    expect(screen.queryByLabelText('Create GitHub repository')).toBeNull();
  });

  it('offers a private repository by default when signed in', async () => {
    await start(true);
    render(<NewProjectDialog />);
    await settle();
    await userEvent.type(screen.getByLabelText('Project name'), 'My thesis');
    expect((screen.getByLabelText('Create GitHub repository') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Private repository') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Repository name') as HTMLInputElement).value).toBe('My-thesis');
  });

  it('keeps the dialog with a retry when the name is taken', async () => {
    await start();
    backend.github.auth.account = { login: 'octo', avatarUrl: null, persistent: true };
    useGithub.setState({ auth: backend.github.auth });
    backend.github.repos.add('project');
    render(<><ConnectDialog /><SyncStatusItem /></>);
    expect(screen.getByRole('dialog').textContent).toContain('/mem/project will be uploaded');
    await userEvent.click(screen.getByRole('button', { name: 'Create repository and upload' }));
    expect(screen.getByRole('alert').textContent).toContain('already exists');
    await userEvent.clear(screen.getByLabelText('Repository name'));
    await userEvent.type(screen.getByLabelText('Repository name'), 'other');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('sync-state').textContent).toBe('Synced');
  });
});

describe('sync status', () => {
  it('shows every state and lets sync be paused', async () => {
    await start(true);
    render(<SyncStatusItem />);
    for (const [state, label] of [['offline', 'Offline'], ['error', 'Sync failed'], ['authRequired', 'sign-in needed']] as const) {
      act(() => backend.emit('syncChanged', { ...backend.github.status, state, ahead: 2, skipped: ['big.bin'] }));
      expect(screen.getByTestId('sync-state').textContent).toContain(label);
    }
    await userEvent.click(screen.getByTestId('sync-state'));
    expect(screen.getByRole('dialog').textContent).toContain('big.bin');
    await userEvent.click(screen.getByRole('button', { name: 'Pause auto-sync' }));
    await settle();
    expect(backend.github.config.auto).toBe(false);
    expect(screen.getByTestId('sync-state').textContent).toBe('Sync paused');
  });

  it('resolves conflicts, including deleted files, only once every file is decided', async () => {
    await start(true);
    backend.github.conflicts.set('main.tex', { base: 'a', ours: 'mine', theirs: 'theirs' });
    backend.github.conflicts.set('old.tex', { base: 'a', ours: null, theirs: 'kept' });
    useSync.setState({ status: { ...backend.github.status, state: 'conflict', conflicts: ['main.tex', 'old.tex'] } });
    render(<ConflictDialog />);
    await settle();
    const resolve = screen.getByRole('button', { name: 'Resolve and upload' }) as HTMLButtonElement;
    await userEvent.click(screen.getByLabelText('Edit a combined version'));
    expect(resolve.disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'old.tex' }));
    await settle();
    expect(screen.queryByLabelText('Edit a combined version')).toBeNull();
    await userEvent.click(screen.getByLabelText('Keep GitHub’s version'));
    await userEvent.click(resolve);
    await settle();
    expect(backend.github.resolved).toEqual([
      { path: 'main.tex', choice: 'merged', text: 'mine' }, { path: 'old.tex', choice: 'theirs' },
    ]);
  });
});
