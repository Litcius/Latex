import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page, test as base } from '@playwright/test';

export const ROOT = resolve(import.meta.dirname, '..');
export const E2E_DIST = process.env.LITCIUS_E2E_DIST ?? join(ROOT, 'node_modules/.cache/litcius-e2e-dist');

export interface Server {
  url: string;
  appUrl: string;
  /** Folder for projects created by a test. */
  workspace: string;
  rpc: <T = unknown>(name: string, args: unknown) => Promise<T>;
  read: (path: string) => string;
}

/** A devserver of its own per test: separate port, data directory and workspace. */
async function startServer(): Promise<{ server: Server; stop: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), 'litcius-e2e-'));
  const workspace = join(dir, 'projects');
  mkdirSync(workspace);
  const token = randomUUID();
  const child: ChildProcess = spawn(
    join(process.env.CARGO_TARGET_DIR ?? join(ROOT, 'target'), 'debug/litcius-devserver'),
    ['--port', '0', '--token', token, '--static', E2E_DIST, '--data-dir', join(dir, 'data')],
    { env: { ...process.env, LITCIUS_NO_OS_TRASH: '1' }, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const url = await new Promise<string>((done, fail) => {
    child.on('exit', (code) => fail(new Error(`devserver exited with ${code}`)));
    child.stdout!.on('data', (chunk: Buffer) => {
      const found = /ready on (http:\/\/\S+)/.exec(chunk.toString());
      if (found) done(found[1]!);
    });
  });
  const server: Server = {
    url,
    appUrl: `${url}/?backend=http&url=${encodeURIComponent(url)}&token=${token}`,
    workspace,
    async rpc<T>(name: string, args: unknown): Promise<T> {
      const response = await fetch(`${url}/rpc/${name}`, {
        method: 'POST', headers: { 'X-Litcius-Token': token }, body: JSON.stringify(args),
      });
      const body = (await response.json()) as T;
      if (!response.ok) throw new Error(`${name}: ${JSON.stringify(body)}`);
      return body;
    },
    read: (path) => readFileSync(join(workspace, path), 'utf8'),
  };
  const stop = () => {
    child.kill('SIGINT');
    setTimeout(() => rmSync(dir, { recursive: true, force: true }), 200);
  };
  return { server, stop };
}

export const test = base.extend<{ app: Server; settings: Record<string, unknown> }>({
  settings: [{}, { option: true }],
  app: async ({ page, settings }, provide) => {
    const { server, stop } = await startServer();
    await page.addInitScript((value) => {
      if (!localStorage.getItem('litcius.settings')) localStorage.setItem('litcius.settings', JSON.stringify(value));
    }, settings);
    await page.addInitScript(() => {
      window.addEventListener('keydown', (e) => {
        const info = () => `${document.activeElement?.tagName}.${String(document.activeElement?.className).slice(0, 25)} focused=${!!document.querySelector('.monaco-editor.focused')} suggest=${!!document.querySelector('.suggest-widget.visible')}`;
        const at = info();
        setTimeout(() => console.log(`KEY ${e.key} prevented=${e.defaultPrevented} ${at} lines=${[...document.querySelectorAll<HTMLElement>('.view-line')].length}`), 0);
      }, true);
    });
    page.on('console', (m) => m.text().startsWith('KEY') && console.log(m.text()));
    if (process.env.RATE) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.RATE) });
    await page.goto(server.appUrl);
    await provide(server);
    stop();
  },
});

export async function createProject(page: Page, app: Server, name: string, template = 'Article'): Promise<void> {
  await page.getByRole('button', { name: /New project/ }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Project name').fill(name);
  await dialog.getByLabel('Create inside folder').fill(app.workspace);
  await dialog.getByRole('radio', { name: new RegExp(`^${template}`) }).check();
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
}

export async function compile(page: Page, status: 'success' | 'failed' = 'success'): Promise<void> {
  await page.getByRole('button', { name: 'Compile', exact: true }).first().click();
  await expect(page.getByTestId('build-status')).toContainText(`Build ${status}`, { timeout: 90_000 });
}

/** Puts the cursor at the end of a 1-based document line (wrapped lines make arrow keys unreliable). */
export async function goToLine(page: Page, line: number): Promise<void> {
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+G');
  const input = page.locator('.quick-input-widget input');
  await input.fill(`:${line}`);
  await input.press('Enter');
  await expect(input).toBeHidden();
  // Monaco updates its focus state after the widget closes; an Enter sent before that is dropped.
  if (process.env.WAIT) await expect(page.locator('.monaco-editor.focused').first()).toBeVisible();
  await page.keyboard.press('End');
}

export const pdfText = (page: Page) => page.locator('.pdf-view .textLayer');
export { expect };
