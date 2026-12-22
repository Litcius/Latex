import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page, test as base } from '@playwright/test';

export { expect };
export const ROOT = resolve(import.meta.dirname, '../../..');
export const E2E_DIST = process.env.LITCIUS_E2E_DIST ?? join(ROOT, 'node_modules/.cache/litcius-analysis-e2e-dist');
/** Screenshots are kept when this names a folder. */
export const SHOTS = process.env.LITCIUS_SHOTS;

export interface App {
  /** Folder for the workspace and the files to import. */
  dir: string;
  workspace: string;
  file: (name: string, text: string) => string;
  read: (path: string) => string;
}

export const test = base.extend<{ app: App; python: boolean; settings: Record<string, unknown> }>({
  python: [true, { option: true }],
  settings: [{}, { option: true }],
  app: async ({ page, python, settings }, provide) => {
    const dir = mkdtempSync(join(tmpdir(), 'litcius-analysis-e2e-'));
    mkdirSync(join(dir, 'files'));
    const token = randomUUID();
    const env: NodeJS.ProcessEnv = { ...process.env, LITCIUS_NO_OS_TRASH: '1' };
    if (!python) delete env.LITCIUS_PYTHON;
    const child: ChildProcess = spawn(
      join(process.env.CARGO_TARGET_DIR ?? join(ROOT, 'target'), 'debug/litcius-devserver'),
      ['--port', '0', '--token', token, '--static', E2E_DIST, '--data-dir', join(dir, 'data'), '--analysis', '--worker', join(ROOT, 'worker')],
      { env, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const url = await new Promise<string>((done, fail) => {
      child.on('exit', (code) => fail(new Error(`devserver exited with ${code}`)));
      child.stdout!.on('data', (chunk: Buffer) => {
        const found = /ready on (http:\/\/\S+)/.exec(chunk.toString());
        if (found) done(found[1]!);
      });
    });
    await page.addInitScript((value) => {
      if (!localStorage.getItem('litcius.settings')) localStorage.setItem('litcius.settings', JSON.stringify(value));
    }, { language: 'en', ...settings });
    await page.goto(`${url}/?backend=http&url=${encodeURIComponent(url)}&token=${token}`);
    const workspace = join(dir, 'study');
    await provide({
      dir, workspace,
      file: (name, text) => {
        const path = join(dir, 'files', name);
        writeFileSync(path, text);
        return path;
      },
      read: (path) => readFileSync(join(workspace, path), 'utf8'),
    });
    child.kill('SIGINT');
    setTimeout(() => rmSync(dir, { recursive: true, force: true }), 500);
  },
});

export async function createWorkspace(page: Page, app: App): Promise<void> {
  await page.getByRole('button', { name: /New workspace/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Create workspace' });
  await dialog.getByLabel('Workspace folder').fill(app.workspace);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace contents' })).toBeVisible();
}

export async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
