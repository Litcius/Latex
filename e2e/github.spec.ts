import type { Page } from '@playwright/test';
import { createProject, expect, goToLine, type Server, test } from './fixtures';

test.use({ serverFlags: ['--mock-github'] });

interface Repo { private: boolean; commits: string[]; files: Record<string, string | null> }
const read = (app: Server, repo: string) => app.rpc<Repo>('mockGithubRead', { repo });
const pushed = (app: Server, repo: string) => async () => (await read(app, repo)).files['main.tex'] ?? '';

async function signIn(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Sync with GitHub/ }).click();
  await page.getByRole('button', { name: 'Sign in with GitHub' }).click();
  await expect(page.getByLabel('Sign-in code')).not.toBeEmpty();
  await expect(page.getByTestId('countdown')).toContainText(':');
  await expect(page.getByText(/Signed in to GitHub as/)).toBeVisible();
}

async function type(page: Page, line: number, text: string): Promise<void> {
  await goToLine(page, line);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText(text);
}

const syncState = (page: Page) => page.getByTestId('sync-state');

test('creates a private repository with the project and pushes each manual save, also after being offline', async ({ page, app }) => {
  await signIn(page);
  await createProject(page, app, 'thesis', 'Blank');
  await expect(syncState(page)).toContainText('Synced');
  const first = await read(app, 'thesis');
  expect(first.private).toBe(true);
  expect(first.commits.length).toBeGreaterThan(0);
  expect(first.files['main.tex']).toContain('\\documentclass');

  await type(page, 5, 'Pushed by Ctrl+S.');
  await page.keyboard.press('Control+S');
  await expect.poll(pushed(app, 'thesis')).toContain('Pushed by Ctrl+S.');

  await app.rpc('mockGithubSetOnline', { online: false });
  await type(page, 5, 'Written offline.');
  await page.keyboard.press('Control+S');
  await expect.poll(() => app.read('thesis/main.tex')).toContain('Written offline.');
  await expect(syncState(page)).toContainText('Offline');
  await app.rpc('mockGithubSetOnline', { online: true });
  await syncState(page).click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(pushed(app, 'thesis')).toContain('Written offline.');
});

test('resolves a conflict with a remote change without losing either version', async ({ page, app }) => {
  await signIn(page);
  await createProject(page, app, 'shared', 'Blank');
  await expect(syncState(page)).toContainText('Synced');
  const original = (await read(app, 'shared')).files['main.tex']!;
  const theirs = original.replace('Start writing here.', 'Written on the other computer.');
  await app.rpc('mockGithubPush', { repo: 'shared', files: [{ path: 'main.tex', text: theirs }] });

  await goToLine(page, original.split('\n').findIndex((l) => l === 'Start writing here.') + 1);
  await page.keyboard.insertText(' And changed here.');
  await page.keyboard.press('Control+S');
  await expect(syncState(page)).toContainText('Sync conflict');
  // The working file is left alone until the user decides.
  expect(app.read('shared/main.tex')).toContain('Start writing here. And changed here.');

  await syncState(page).click();
  await page.getByRole('button', { name: 'Resolve conflicts…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Resolve sync conflicts' });
  await expect(dialog.locator('.diff')).toContainText('other computer');
  await dialog.getByLabel('Keep GitHub’s version').check();
  await dialog.getByRole('button', { name: 'Resolve and upload' }).click();
  await expect(syncState(page)).toContainText('Synced');
  await expect.poll(() => app.read('shared/main.tex')).toContain('other computer');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('other computer');

  // The version that lost is still in the history and can be brought back.
  await page.getByRole('tab', { name: 'GitHub history' }).click();
  const commits = page.getByRole('list', { name: 'Commits' }).getByRole('button');
  await expect(commits.first()).toBeVisible();
  const projectId = await app.rpc<{ id: string }>('projectOpen', { root: `${app.workspace}/shared` });
  const log = await app.rpc<{ id: string; shortId: string }[]>('gitLog', { projectId: projectId.id, limit: 20 });
  let mine = '';
  for (const commit of log) {
    const { text } = await app.rpc<{ text: string }>('gitReadFile', { projectId: projectId.id, commit: commit.id, path: 'main.tex' });
    if (text.includes('And changed here.')) mine = commit.shortId;
  }
  expect(mine).not.toBe('');
  await commits.filter({ hasText: mine }).click();
  await page.getByRole('button', { name: 'Restore this version' }).click();
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('And changed here.');
  await expect.poll(() => app.read('shared/main.tex')).toContain('And changed here.');
});

test('keeps the project when the repository cannot be created and offers a retry', async ({ page, app }) => {
  await signIn(page);
  await app.rpc('mockGithubSetOnline', { online: false });
  await createProject(page, app, 'retry', 'Blank');
  const dialog = page.getByRole('dialog', { name: 'Connect to GitHub' });
  await expect(dialog).toContainText('safe on this computer');
  expect(app.read('retry/main.tex')).toContain('\\documentclass');
  await app.rpc('mockGithubSetOnline', { online: true });
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog).toBeHidden();
  await expect(syncState(page)).toContainText('Synced');
});

test('shows denied sign-in and accepts a token instead', async ({ page, app }) => {
  await app.rpc('mockGithubDevice', { outcome: 'denied' });
  await page.getByRole('button', { name: /Sync with GitHub/ }).click();
  await page.getByRole('button', { name: 'Sign in with GitHub' }).click();
  await expect(page.getByRole('alert')).toContainText('denied');
  await page.getByText('Use a personal access token instead').click();
  await page.getByLabel('Personal access token').fill('ghp_mock_token_for_tests');
  await page.getByRole('button', { name: 'Sign in with token' }).click();
  await expect(page.getByText(/Signed in to GitHub as/)).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with GitHub' })).toBeVisible();
});
