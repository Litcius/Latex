import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, createProject, expect, goToLine, test } from './fixtures';

test('moves a file into a folder by dragging it in the tree', async ({ page, app }) => {
  await createProject(page, app, 'drag', 'Blank');
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('parts');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'New file' }).click();
  await page.getByRole('dialog', { name: 'New file' }).getByLabel('Name').fill('notes.tex');
  await page.keyboard.press('Enter');
  const folder = page.getByRole('treeitem', { name: /parts/ });
  // The new file may have been created next to the focused folder or at the top level.
  await page.getByRole('treeitem', { name: /notes\.tex/ }).dragTo(folder);
  await expect.poll(() => existsSync(join(app.workspace, 'drag/parts/notes.tex'))).toBe(true);
  expect(existsSync(join(app.workspace, 'drag/notes.tex'))).toBe(false);
  await expect(page.getByRole('tab', { name: 'notes.tex' })).toBeVisible();
});

test('compiles by itself after a save when auto-compile is on', async ({ page, app }) => {
  await createProject(page, app, 'auto', 'Blank');
  await page.getByLabel('Auto').click();
  await expect(page.getByLabel('Auto')).toBeChecked();
  await expect(page.getByTestId('build-status')).toContainText('Not compiled');
  await goToLine(page, 5);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Compiled without pressing anything.');
  await expect(page.getByTestId('build-status')).toContainText('Build success', { timeout: 60_000 });
  await expect(page.locator('.pdf-view .textLayer').first()).toContainText('without pressing anything');
});

test('cancels a compile that would never finish', async ({ page, app }) => {
  await createProject(page, app, 'endless', 'Blank');
  await goToLine(page, 5);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('\\loop\\iftrue\\repeat');
  await page.getByRole('button', { name: 'Compile', exact: true }).first().click();
  const cancel = page.getByRole('button', { name: /^Cancel \d+s$/ });
  // Once the counter moves, the engine is running.
  await expect(cancel).toHaveText(/Cancel [1-9]\d*s/);
  await cancel.click();
  await expect(page.getByTestId('build-status')).toContainText('Build cancelled');
  await expect(page.getByRole('button', { name: 'Compile', exact: true }).first()).toBeVisible();
});

test('exports a PDF and a ZIP that compiles with plain latexmk elsewhere', async ({ page, app }) => {
  await createProject(page, app, 'export', 'Article');
  await compile(page);
  const pdf = join(app.workspace, 'out.pdf');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  await page.getByRole('dialog', { name: 'Export PDF' }).getByRole('textbox').fill(pdf);
  await page.keyboard.press('Enter');
  await expect(page.getByText('PDF exported to')).toBeVisible();
  expect(readFileSync(pdf).subarray(0, 5).toString()).toBe('%PDF-');

  const zip = join(app.workspace, 'export.zip');
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('Export project as ZIP');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Export project as ZIP' }).getByRole('textbox').fill(zip);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Exported \d+ files/)).toBeVisible();

  // Outside Litcius: a fresh folder and only standard TeX tools.
  const outside = join(app.workspace, 'outside');
  mkdirSync(outside);
  execFileSync('python3', ['-I', '-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, outside]);
  execFileSync('latexmk', ['-pdf', '-interaction=nonstopmode', '-halt-on-error', '-norc', 'main.tex'], { cwd: outside, stdio: 'pipe' });
  expect(readFileSync(join(outside, 'main.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
});

test('asks before following a link in the PDF', async ({ page, app, context }) => {
  await context.route('https://example.invalid/**', (route) => route.fulfill({ contentType: 'text/html', body: 'stub' }));
  await createProject(page, app, 'links', 'Blank');
  await goToLine(page, 1);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('\\usepackage{hyperref}');
  await goToLine(page, 6);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('\\href{https://example.invalid/paper}{Outside link}');
  await compile(page);
  const link = page.locator('.pdf-view .pdf-link').first();
  await link.click();
  const dialog = page.getByRole('dialog', { name: 'External link' });
  await expect(dialog).toContainText('https://example.invalid/paper');
  expect(context.pages()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(context.pages()).toHaveLength(1);
  await link.click();
  const opened = context.waitForEvent('page');
  await dialog.getByRole('button', { name: 'Open in browser' }).click();
  await (await opened).close();
});
