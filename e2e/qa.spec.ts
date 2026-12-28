/** QA mode: what the status says, and the element ids a tester relies on. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { QaStatus } from '../src/qa/snapshot';
import { compile, createProject, expect, test } from './fixtures';

const status = (page: Page) => page.evaluate(() => (window as { __litciusQa?: unknown }).__litciusQa as QaStatus | undefined);

async function expectIds(page: Page, ids: string[]): Promise<void> {
  for (const id of ids) await expect(page.locator(`[id="${id}"]`), id).toHaveCount(1);
  const twice = await page.evaluate(() => {
    const all = [...document.querySelectorAll('[id]')].map((e) => e.id);
    return all.filter((id, i) => all.indexOf(id) !== i);
  });
  expect(twice).toEqual([]);
}

test('publishes nothing while off', async ({ page, app }) => {
  await createProject(page, app, 'doc', 'Blank');
  await page.waitForTimeout(2500);
  expect(await status(page)).toBeUndefined();
  await expect(page.locator('#status-qa')).toHaveCount(0);
});

test('reports the screen while on, and ids are unique', async ({ page, app }) => {
  await expectIds(page, ['welcome-new', 'welcome-open', 'welcome-import', 'welcome-settings', 'welcome-toolchain', 'welcome-report']);
  await page.locator('#welcome-settings').click();
  await expectIds(page, ['dialog-settings', 'dialog-settings-ok', 'settings-qa-mode', 'settings-theme', 'settings-language', 'settings-font-size', 'settings-word-wrap', 'settings-check-updates']);
  await page.locator('#settings-qa-mode').check();
  await expect.poll(async () => (await status(page))?.ui.dialog).toBe('settings');
  expect((await status(page))!.screen).toBe('start');
  await page.locator('#dialog-settings-ok').click();

  await createProject(page, app, 'doc', 'Blank');
  await expect(page.locator('#status-qa')).toBeVisible();
  await expect.poll(async () => (await status(page))?.project?.name).toBe('doc');
  await expectIds(page, [
    'toolbar-home', 'toolbar-sidebar', 'toolbar-insert', 'toolbar-mode-source', 'toolbar-mode-visual', 'toolbar-mode-split',
    'toolbar-focus', 'toolbar-compile', 'toolbar-auto', 'toolbar-build-settings', 'toolbar-panel', 'toolbar-search',
    'toolbar-settings', 'status-problems', 'status-compile', 'status-save', 'status-qa', 'tab-files', 'pdf-compile',
  ]);

  await page.locator('#toolbar-mode-split').click();
  await expect.poll(async () => (await status(page))?.editor.mode).toBe('split');
  await compile(page);
  await expect.poll(async () => (await status(page))?.build.state).toBe('success');
  const built = (await status(page))!;
  expect(built.build.pdfPath).toMatch(/doc[\\/].litcius[\\/]build[\\/]main\.pdf$/);
  expect(built.editor).toMatchObject({ activeFile: 'main.tex', saved: true });
  await expectIds(page, ['pdf-zoom-in', 'pdf-page-input', 'pdf-find', 'pdf-export', 'pdf-mode-view']);

  writeFileSync(join(app.workspace, 'doc/main.tex'), '\\documentclass{article}\n\\begin{document}\n\\nosuchcommand\n\\end{document}\n');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('nosuchcommand');
  await compile(page, 'failed');
  await expect.poll(async () => (await status(page))?.build.state).toBe('failed');
  const failed = (await status(page))!.build;
  expect(failed.errors).toBeGreaterThan(0);
  expect(failed.diagnostics[0]).toMatchObject({ severity: 'error', file: 'main.tex', line: 3 });
  expect(failed.pdfStale).toBe(true);
  await expect(page.locator('#tab-problems')).toHaveCount(1);

  await page.locator('#toolbar-build-settings').click();
  await expect.poll(async () => (await status(page))?.ui.dialog).toBe('build-config');
  await expectIds(page, ['dialog-build-config', 'dialog-build-config-ok', 'dialog-build-config-cancel', 'trust-toggle']);
  await page.locator('#dialog-build-config-cancel').click();

  await page.locator('#toolbar-home').click();
  await expect.poll(async () => (await status(page))?.screen).toBe('start');
  expect((await status(page))!.project).toBeNull();
  await expectIds(page, ['welcome-recent-0']);

  await page.locator('#welcome-settings').click();
  await page.locator('#settings-qa-mode').uncheck();
  await expect.poll(() => status(page)).toBeUndefined();
});
