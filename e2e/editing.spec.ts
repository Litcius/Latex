import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, createProject, expect, goToLine, pdfText, test } from './fixtures';

const lineOf = (text: string, needle: string) => text.split('\n').findIndex((l) => l.includes(needle)) + 1;

test('creates from a template, compiles and shows the PDF without any network access', async ({ page, app }) => {
  const external: string[] = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(app.url) || /^(data|blob):/.test(url)) return route.continue();
    external.push(url);
    return route.abort();
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.reload();
  await createProject(page, app, 'paper');
  await compile(page);
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  await expect(pdfText(page).first()).toContainText(/\w{4,}/);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('autosaves edits to disk and keeps them out of recovery', async ({ page, app }) => {
  await createProject(page, app, 'save', 'Blank');
  await goToLine(page, lineOf(app.read('save/main.tex'), '\\begin{document}'));
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Autosaved sentence.');
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved');
  await expect.poll(() => app.read('save/main.tex')).toContain('Autosaved sentence.');
});

test('jumps to the diagnostic and keeps the last good PDF', async ({ page, app }) => {
  await createProject(page, app, 'broken', 'Blank');
  const line = lineOf(app.read('broken/main.tex'), '\\begin{document}');
  await goToLine(page, line);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Good text first.');
  await compile(page);
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  await goToLine(page, line + 1);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('\\undefinedmacro');
  await compile(page, 'failed');
  await expect(page.getByText('Showing the last successful build.')).toBeVisible();
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  await page.keyboard.press('Control+Home');
  await page.getByRole('button', { name: /Undefined control sequence/ }).first().click();
  await expect(page.locator('.status-bar')).toContainText(`Ln ${line + 2},`);
  await expect(page.locator('.monaco-editor .squiggly-error').first()).toBeVisible();
});

test('navigates between source and PDF with SyncTeX in both directions', async ({ page, app }) => {
  await createProject(page, app, 'sync', 'Blank');
  const line = lineOf(app.read('sync/main.tex'), '\\begin{document}');
  await goToLine(page, line);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Alpha paragraph near the top.\n\n\\vspace{8cm}\n\nZulu paragraph further down.');
  await compile(page);
  // Precondition of the line numbers below; compile has saved the buffer.
  expect(app.read('sync/main.tex').split('\n')[line + 4]).toBe('Zulu paragraph further down.');
  await expect(pdfText(page).first()).toContainText('Zulu');
  await goToLine(page, line + 5);
  await page.keyboard.press('Control+Alt+J');
  await expect(page.getByTestId('synctex-highlight').first()).toBeVisible();
  await goToLine(page, 1);
  await pdfText(page).getByText('Zulu').first().dblclick();
  await expect(page.locator('.status-bar')).toContainText(`Ln ${line + 5},`);
});

test('shows a conflict for external changes and never overwrites silently', async ({ page, app }) => {
  await createProject(page, app, 'clash', 'Blank');
  await page.getByRole('button', { name: /^Settings/ }).click();
  await page.getByRole('checkbox', { name: 'Save automatically' }).uncheck();
  await page.getByRole('button', { name: 'Done' }).click();
  await goToLine(page, 1);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('% my change');
  await expect(page.getByTestId('save-state')).toContainText('unsaved');
  writeFileSync(join(app.workspace, 'clash/main.tex'), '% their change\n');
  const dialog = page.getByRole('dialog', { name: /changed on disk/ });
  await expect(dialog).toBeVisible();
  expect(app.read('clash/main.tex')).toBe('% their change\n');
  await dialog.getByRole('button', { name: 'Keep my version' }).click();
  await expect.poll(() => app.read('clash/main.tex')).toContain('% my change');
});
