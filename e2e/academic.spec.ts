import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, createProject, expect, goToLine, pdfText, type Server, test } from './fixtures';
import type { Page } from '@playwright/test';

const lineOf = (app: Server, file: string, part: string) => app.read(file).split('\n').findIndex((l) => l.includes(part)) + 1;
const view = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();

test.describe('references', () => {
// A fake DOI service on loopback answers; nothing leaves the machine.
test.use({ serverFlags: ['--mock-doi'] });

test('imports by DOI, cites, renames the key and compiles', async ({ page, app }) => {
  await createProject(page, app, 'refs', 'Article');
  await view(page, 'Bibliography');
  await expect(page.getByRole('button', { name: /example2024/ })).toContainText('Cited 1×');
  await page.getByRole('button', { name: 'Import references' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import references' });
  await dialog.getByLabel('DOI').fill('10.5555/malformed');
  await dialog.getByRole('button', { name: 'Look up DOI' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await app.rpc('mockDoiSetOnline', { online: false });
  await dialog.getByLabel('DOI').fill('10.5555/12345678');
  await dialog.getByRole('button', { name: 'Look up DOI' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Are you offline?');
  await app.rpc('mockDoiSetOnline', { online: true });
  await dialog.getByRole('button', { name: 'Look up DOI' }).click();
  await expect(dialog.getByRole('list', { name: 'Preview' })).toContainText('Journal of Psychoceramics');
  expect(app.read('refs/references.bib')).not.toContain('Psychoceramics');
  await dialog.getByRole('button', { name: 'Add reference' }).click();
  await expect.poll(() => app.read('refs/references.bib')).toContain('@article{carberry2008unified,');

  await goToLine(page, lineOf(app, 'refs/main.tex', '\\label{sec:intro}'));
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('See ');
  await page.getByRole('button', { name: /carberry2008unified/ }).click();
  await page.getByRole('button', { name: 'Cite', exact: true }).click();
  await expect.poll(() => app.read('refs/main.tex')).toContain('\\citep{carberry2008unified}');

  await page.getByRole('button', { name: 'Rename key' }).click();
  const rename = page.getByRole('dialog', { name: /Rename carberry2008unified/ });
  await rename.getByLabel('New citation key').fill('carberry08');
  await rename.getByRole('button', { name: 'Preview changes' }).click();
  await expect(rename.getByRole('list', { name: 'Changes' })).toContainText('main.tex');
  await rename.getByRole('button', { name: 'Rename everywhere' }).click();
  await expect.poll(() => app.read('refs/main.tex')).toContain('\\citep{carberry08}');
  await expect.poll(() => app.read('refs/references.bib')).toContain('@article{carberry08,');
  await compile(page);
  await expect(pdfText(page).first()).toContainText(/high-energy metaphysics/i);
});
});

test('generates a nomenclature, inserts a quantity, counts words and applies a quick fix', async ({ page, app }) => {
  await createProject(page, app, 'tools', 'Article');
  await view(page, 'Symbols and nomenclature');
  await page.getByRole('button', { name: 'New symbol' }).click();
  const form = page.getByRole('dialog', { name: 'New symbol or abbreviation' });
  await form.getByLabel('Symbol or abbreviation').fill('\\alpha');
  await form.getByLabel('Name').fill('Learning rate');
  await form.getByLabel(/Unit/).fill('\\per\\second');
  await form.getByRole('button', { name: 'Save' }).click();
  // the first save creates the file
  await expect(() => expect(app.read('tools/.litcius/symbols.json')).toContain('Learning rate')).toPass({ timeout: 20_000 });

  await goToLine(page, lineOf(app, 'tools/main.tex', '\\label{sec:intro}'));
  await page.getByRole('button', { name: 'Update nomenclature' }).click();
  await expect.poll(() => app.read('tools/main.tex')).toContain('% END litcius:nomenclature');
  expect(app.read('tools/main.tex')).toContain('\\usepackage{siunitx}');

  await goToLine(page, lineOf(app, 'tools/main.tex', '\\maketitle'));
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Quantity or unit…' }).click();
  await page.getByLabel(/Value/).fill('9.81');
  await page.getByRole('button', { name: 'Insert', exact: true }).last().click();
  await expect.poll(() => app.read('tools/main.tex')).toContain('\\qty{9.81}{\\metre}');
  await compile(page);
  await expect(pdfText(page).first()).toContainText('Learning rate');

  await page.getByTitle('Statistics for the whole document').click();
  const stats = page.getByRole('dialog', { name: 'Document statistics' });
  await expect(stats.getByTestId('stat-equations')).toHaveText('1');
  await expect(stats.getByTestId('stat-words')).not.toHaveText('0');
  await stats.getByRole('button', { name: 'Done' }).click();

  await goToLine(page, lineOf(app, 'tools/main.tex', '\\maketitle'));
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('See \\ref{sec:Intro}.');
  await view(page, 'References and problems check');
  await page.getByRole('button', { name: 'Change to “sec:intro”' }).click();
  await expect.poll(() => app.read('tools/main.tex')).toContain('See \\ref{sec:intro}.');
});

test.describe('with GitHub', () => {
  test.use({ serverFlags: ['--mock-github'] });

  test('uploads a change made by another program and settles again', async ({ page, app }) => {
    await page.getByRole('button', { name: /Sync with GitHub/ }).click();
    await page.getByRole('button', { name: 'Sign in with GitHub' }).click();
    await expect(page.getByText(/Signed in to GitHub as/)).toBeVisible();
    await createProject(page, app, 'outside', 'Blank');
    const state = page.getByTestId('sync-state');
    await expect(state).toContainText('Synced');
    await state.click();
    await page.getByText('Upload timing for automatic saves').click();
    await page.getByLabel(/Wait after the last save/).fill('1');
    await page.getByLabel(/Wait after the last save/).press('Enter');
    await page.keyboard.press('Escape');
    // Immediately after a write of the app's own: the change must still be noticed.
    await goToLine(page, 1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+S');
    writeFileSync(join(app.workspace, 'outside/added.tex'), 'written by another program\n');
    await expect.poll(async () => (await app.rpc<{ files: Record<string, string> }>('mockGithubRead', { repo: 'outside' })).files['added.tex'], { timeout: 30_000 })
      .toContain('another program');
    await expect(state).toContainText('Synced');
    // No echo of the sync itself keeps it busy.
    await page.waitForTimeout(3000);
    await expect(state).toContainText('Synced');
  });
});
