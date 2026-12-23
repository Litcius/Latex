import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { compile, createProject, expect, goToLine, ROOT, type Server, test } from './fixtures';

async function importZip(page: Page, app: Server, source: string, name: string): Promise<void> {
  const zip = join(app.workspace, `${name}.zip`);
  execFileSync('python3', ['-I', '-c', `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w') as z:
    for base, _, names in os.walk(src):
        for name in names:
            path = os.path.join(base, name)
            z.write(path, os.path.relpath(path, src))
`, source, zip]);
  await page.getByRole('button', { name: /Import Overleaf ZIP/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Import Overleaf ZIP' });
  await dialog.getByLabel('ZIP file').fill(zip);
  await dialog.getByLabel('Create inside folder').fill(app.workspace);
  await dialog.getByLabel('Project name').fill(name);
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
}

test('imports a multi-file Overleaf ZIP and compiles it once trusted, as it uses biber', async ({ page, app }) => {
  await importZip(page, app, join(ROOT, 'tests/fixtures/projects/overleaf'), 'imported');
  await expect(page.getByRole('treeitem', { name: /chapters/ })).toBeVisible();

  const compileButton = page.getByRole('button', { name: 'Compile', exact: true }).first();
  const question = page.getByRole('dialog', { name: 'Compiling this project needs your trust' });
  await compileButton.click();
  await expect(question).toContainText('can run any program on this computer, not only read files', { timeout: 90_000 });
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByTestId('build-status')).toContainText('needs your trust');
  await expect(page.locator('.pdf-page canvas')).toHaveCount(0);
  const trusted = async () => (await app.rpc<{ trusted: boolean }>('projectOpen', { root: join(app.workspace, 'imported') })).trusted;
  expect(await trusted()).toBe(false);

  await compileButton.click();
  await question.getByRole('button', { name: 'Trust this project' }).click();
  await expect(page.getByTestId('build-status')).toContainText('Build success', { timeout: 90_000 });
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  expect(await trusted()).toBe(true);
});

test('compiles an imported ZIP without biber untrusted, where TeX confines reads', async ({ page, app }) => {
  const source = join(app.workspace, 'plain-source');
  mkdirSync(source);
  writeFileSync(join(source, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nImported.\n\\end{document}\n');
  await importZip(page, app, source, 'plain');
  await compile(page);
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await app.rpc<{ trusted: boolean }>('projectOpen', { root: join(app.workspace, 'plain') })).trusted).toBe(false);
});

test.describe('after an unexpected termination', () => {
  test.use({ settings: { autosave: false } });

  test('offers the unsaved work with a diff', async ({ page, app, context }) => {
    await createProject(page, app, 'crash', 'Blank');
    await goToLine(page, 1);
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('% never saved');
    // The recovery copy is written about a second after typing.
    await page.waitForTimeout(2000);
    await page.close(); // closes without running beforeunload, like a crash
    expect(app.read('crash/main.tex')).not.toContain('never saved');

    const next = await context.newPage();
    await next.goto(app.appUrl);
    await next.getByRole('button', { name: /crash/ }).click();
    const dialog = next.getByRole('dialog', { name: /Unsaved changes found/ });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Restore recovered text' }).click();
    await expect(next.getByTestId('save-state')).toContainText('unsaved');
    await next.keyboard.press('Control+S');
    await expect.poll(() => app.read('crash/main.tex')).toContain('% never saved');
  });
});

test('manages files and completes labels and citations', async ({ page, app }) => {
  await createProject(page, app, 'files', 'Article');
  await page.getByRole('button', { name: 'New file' }).click();
  await page.getByRole('dialog', { name: 'New file' }).getByLabel('Name').fill('extra.tex');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'extra.tex' })).toBeVisible();
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.type('\\cite{');
  await expect(page.locator('.suggest-widget .monaco-list-row').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('treeitem', { name: /extra\.tex/ }).focus();
  await page.keyboard.press('F2');
  await page.getByRole('dialog', { name: 'Rename' }).getByLabel('New name').fill('renamed.tex');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'renamed.tex' })).toBeVisible();
  await expect.poll(() => app.read('files/renamed.tex')).toContain('\\cite{');
});

test('searches, replaces, snapshots and restores', async ({ page, app }) => {
  await createProject(page, app, 'tools', 'Blank');
  const original = app.read('tools/main.tex');
  await page.getByRole('tab', { name: 'Snapshots' }).click();
  await page.getByLabel('Snapshot label').fill('before');
  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await expect(page.getByText('before', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle replace' }).click();
  await page.getByRole('searchbox', { name: 'Search in project' }).fill('article');
  await page.getByLabel('Replace with').fill('report');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await page.getByRole('dialog', { name: 'Replace?' }).getByRole('button', { name: 'Replace' }).click();
  await expect.poll(() => app.read('tools/main.tex')).toContain('{report}');

  await page.getByRole('tab', { name: 'Snapshots' }).click();
  await page.getByRole('button', { name: 'Restore' }).first().click();
  await page.getByRole('dialog', { name: 'Restore snapshot?' }).getByRole('button', { name: 'Restore' }).click();
  await expect.poll(() => app.read('tools/main.tex')).toBe(original);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('article');
});

test('takes a click on Compile as soon as a new project is on screen', async ({ page, app }) => {
  // whatever is still loading must not leave the dialog over the project
  await page.route('**/rpc/fsTree', async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue();
  });
  await page.getByRole('button', { name: 'New project' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Create inside folder').fill(app.workspace);
  await dialog.getByLabel('Project name').fill('early');
  await dialog.getByRole('button', { name: 'Create' }).click();
  const button = page.getByRole('button', { name: 'Compile', exact: true }).first();
  await expect(button).toBeVisible();
  const box = (await button.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // as a person does, without waiting
  await expect(page.getByTestId('build-status')).toContainText('Build success', { timeout: 90_000 });
});
