/** The research panel on a copy of the synthetic aerodynamics workspace. */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { audit } from './axe';
import { compile, expect, goToLine, pdfText, ROOT, type Server, test } from './fixtures';

const FIXTURE = join(ROOT, 'protocol/fixtures/aerodynamics-synthetic');
const MANUSCRIPT = [
  '\\documentclass{article}',
  '\\begin{document}',
  'First paragraph.',
  '',
  'The slope is ',
  '',
  'Last paragraph.',
  '',
  '\\end{document}',
  '',
].join('\n');

function copyWorkspace(app: Server, name: string): string {
  const to = join(app.workspace, name);
  cpSync(FIXTURE, to, { recursive: true });
  writeFileSync(join(to, 'manuscript/main.tex'), MANUSCRIPT);
  return to;
}

async function openFolder(page: Page, path: string): Promise<void> {
  await page.getByRole('button', { name: /Open folder/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Open a project folder' });
  await dialog.getByRole('textbox').fill(path);
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
}

const shot = async (page: Page, name: string, theme: string) => {
  if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, `${name}-${theme}.png`) });
};
const panel = (page: Page) => page.getByRole('tab', { name: 'Research artifacts' }).click();
const card = (page: Page, id: string) => page.getByTestId(`artifact-${id}`);
const command = async (page: Page, title: string) => {
  await page.keyboard.press('Control+Shift+P');
  await page.getByRole('combobox', { name: 'Type a command' }).fill(title);
  await page.keyboard.press('Enter');
};
const source = (page: Page) => page.locator('.monaco-editor .view-lines').first();
const change = (file: string, from: string, to: string) => {
  const text = readFileSync(file, 'utf8');
  expect(text).toContain(from);
  writeFileSync(file, text.replace(from, to));
};

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ settings: { theme } });

    test('inserts artifacts, compiles, follows a change on disk and shows provenance', async ({ page, app }) => {
      test.setTimeout(240_000);
      const root = copyWorkspace(app, 'aero');
      const main = join(root, 'manuscript/main.tex');
      const saved = () => readFileSync(main, 'utf8');
      await openFolder(page, root);
      await panel(page);
      await expect(card(page, 'lift-curve-figure')).toContainText('Current');
      await audit(page, 'research panel');
      await shot(page, 'research-panel', theme);

      // the figure by button, at the cursor
      await goToLine(page, 7);
      await card(page, 'lift-curve-figure').getByRole('button', { name: /^Insert/ }).click();
      await expect.poll(saved).toContain('\\includegraphics[width=\\linewidth]{results/figures/lift_curve.pdf}');
      expect(saved()).toContain('\\usepackage{graphicx}');
      // snippet and preamble line are one undo step
      await source(page).click();
      await page.keyboard.press('Control+Z');
      await expect.poll(saved).toBe(MANUSCRIPT);
      await page.keyboard.press('Control+Y');
      await expect.poll(saved).toContain('lift_curve.pdf');

      // a value macro dropped into the source, chosen from the set
      const editor = page.locator('.monaco-editor').first();
      const outer = (await editor.boundingBox())!;
      const line = (await source(page).locator('.view-line', { hasText: 'The slope is' }).boundingBox())!;
      await card(page, 'aerodynamics-macros').dragTo(editor, { targetPosition: { x: line.x - outer.x + 110, y: line.y - outer.y + 8 } });
      const chooser = page.getByRole('dialog', { name: 'Choose a value' });
      await expect(chooser).toBeVisible();
      await audit(page, 'value chooser');
      await chooser.getByRole('button', { name: /LiftCurveSlope/ }).first().click();
      await expect.poll(saved).toContain('\\LiftCurveSlope{}');
      expect(saved()).toContain('\\input{results/values/aerodynamics.tex}');

      // the table dropped onto a block in Visual mode
      await command(page, 'Visual mode');
      const last = page.getByRole('listitem').filter({ hasText: 'Last paragraph.' });
      await expect(last).toBeVisible();
      await card(page, 'lift-table').dragTo(last);
      await expect.poll(saved).toContain('\\input{results/tables/lift_coefficients.tex}');

      // provenance from a Visual block
      await page.getByRole('listitem').filter({ hasText: 'Figure' }).first().click({ position: { x: 5, y: 5 } });
      const properties = page.getByRole('button', { name: 'Properties' });
      if (await properties.isVisible()) await properties.click();
      await page.getByRole('button', { name: 'Show provenance' }).click();
      const provenance = page.getByRole('region', { name: 'Provenance' });
      await expect(provenance).toContainText('lift-curve-figure');
      await command(page, 'Source mode');
      await command(page, 'Split mode (source and PDF)');

      await compile(page);
      await expect(pdfText(page).first()).toContainText('0.1040', { timeout: 30_000 });
      await expect(pdfText(page).first()).toContainText('0.6029', { timeout: 30_000 });

      // the figure's provenance, from the cursor
      await page.getByRole('button', { name: 'Back to all artifacts' }).click();
      const at = saved().split('\n').findIndex((l) => l.includes('includegraphics')) + 1;
      await goToLine(page, at);
      await page.keyboard.press('Control+Alt+P');
      await expect(provenance).toContainText('wind-tunnel-dataset');
      await expect(provenance).toContainText('lift-regression-analysis');
      await expect(provenance).toContainText('fixture-script 1');
      await expect(provenance).toContainText('unchanged');
      await expect(provenance).toContainText('not recorded');
      await audit(page, 'provenance');
      await shot(page, 'research-provenance', theme);
      // nothing is guessed where nothing is linked
      await page.getByRole('button', { name: 'Back to all artifacts' }).click();
      await goToLine(page, saved().split('\n').findIndex((l) => l.startsWith('First')) + 1);
      await page.keyboard.press('Control+Alt+P');
      await expect(page.getByText('No artifact is linked here.')).toBeVisible();

      // provenance from the PDF: the place in the generated table, found through SyncTeX
      await pdfText(page).getByText('0.6029').first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Show provenance' }).click();
      await expect(provenance).toContainText('linear-range-dataset');
      await page.getByRole('button', { name: 'Back to all artifacts' }).click();

      // the analysis writes a new table: the panel says so, and the next build shows it
      change(join(root, 'results/tables/lift_coefficients.tex'), '0.6029', '0.7777');
      await expect(card(page, 'lift-table')).toContainText('Conflicting', { timeout: 30_000 });
      await expect(card(page, 'lift-table')).toContainText('the file differs from what was generated');
      await compile(page);
      await expect(pdfText(page).first()).toContainText('0.7777', { timeout: 30_000 });

      // the outline lists what the document uses
      await command(page, 'Show outline');
      await expect(page.getByRole('navigation', { name: 'Research artifacts in the document' })).toBeVisible();
      await audit(page, 'outline with artifacts');
    });

    test('asks before reading a workspace above the project, and keeps copies current', async ({ page, app }) => {
      test.setTimeout(180_000);
      const root = copyWorkspace(app, 'above');
      const project = join(root, 'manuscript');
      await openFolder(page, project);
      await panel(page);
      await expect(page.getByText('A workspace was found in a parent folder.')).toBeVisible();
      await expect(page.getByTestId('artifact-lift-table')).toHaveCount(0);

      await page.getByRole('button', { name: 'Review access…' }).click();
      const dialog = page.getByRole('dialog', { name: 'Allow this project to use a research workspace?' });
      await expect(dialog).toContainText(root);
      await expect(dialog).toContainText('copy artifact files into itself');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await audit(page, 'access dialog');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByTestId('artifact-lift-table')).toHaveCount(0);
      await page.getByRole('button', { name: 'Review access…' }).click();
      await dialog.getByRole('button', { name: 'Allow access' }).click();
      await expect(card(page, 'lift-table')).toBeVisible();

      await goToLine(page, 7);
      await card(page, 'lift-table').getByRole('button', { name: /^Insert/ }).click();
      const copy = join(project, 'linked/results/tables/lift_coefficients.tex');
      await expect.poll(() => existsSync(copy)).toBe(true);
      await expect.poll(() => readFileSync(join(project, 'main.tex'), 'utf8')).toContain('\\input{linked/results/tables/lift_coefficients.tex}');
      await compile(page);
      await expect(pdfText(page).first()).toContainText('0.6029', { timeout: 30_000 });

      change(join(root, 'results/tables/lift_coefficients.tex'), '0.6029', '0.7777');
      await expect(card(page, 'lift-table')).toContainText('Conflicting', { timeout: 30_000 });
      await compile(page);
      await expect(pdfText(page).first()).toContainText('0.7777', { timeout: 30_000 });
      expect(readFileSync(copy, 'utf8')).toContain('0.7777');
      await expect(page.getByTestId('last-refresh')).toContainText('linked/results/tables/lift_coefficients.tex');
    });
  });
}

test('recovers an interrupted publication only when asked', async ({ page, app }) => {
  const root = copyWorkspace(app, 'broken');
  const journal = join(root, '.litcius/journal/run-1.json');
  mkdirSync(join(root, '.litcius/journal'), { recursive: true });
  writeFileSync(journal, JSON.stringify({ schemaVersion: '1.0', state: 'prepared', host: 'another-computer', artifacts: ['lift-table'], entries: [] }));
  await openFolder(page, root);
  await panel(page);
  await expect(page.getByText('A publication was interrupted. Builds wait until it is recovered.')).toBeVisible();
  await expect(card(page, 'lift-table')).toContainText('interrupted publication');
  await audit(page, 'interrupted publication');
  await page.getByRole('button', { name: 'Compile', exact: true }).first().click();
  const blocked = page.getByRole('dialog', { name: 'Results are being published' });
  await expect(blocked).toContainText('nothing was compiled');
  await blocked.getByRole('button', { name: 'Show research artifacts' }).click();

  await page.getByRole('button', { name: 'Recover…' }).click();
  const confirm = page.getByRole('dialog', { name: 'Recover the interrupted publication?' });
  await expect(confirm).toContainText(root);
  await confirm.getByRole('button', { name: 'Recover' }).click();
  const force = page.getByRole('dialog', { name: 'Recover a publication from another computer?' });
  await expect(force).toBeVisible();
  expect(existsSync(journal)).toBe(true);
  await force.getByRole('button', { name: 'Recover anyway' }).click();
  await expect.poll(() => existsSync(journal)).toBe(false);
  await expect(card(page, 'lift-table')).toContainText('Current');
  await compile(page);
});

test('leaves an ordinary folder untouched', async ({ page, app }) => {
  const root = join(app.workspace, 'plain');
  cpSync(join(FIXTURE, 'manuscript'), root, { recursive: true });
  writeFileSync(join(root, 'main.tex'), MANUSCRIPT);
  const before = readdirSync(root, { recursive: true }).sort();
  await openFolder(page, root);
  await panel(page);
  await expect(page.getByText('This folder is not a research workspace.')).toBeVisible();
  await audit(page, 'not a workspace');
  await page.getByRole('button', { name: 'Make this folder a research workspace…' }).click();
  await page.getByRole('dialog', { name: 'Create a research workspace?' }).getByRole('button', { name: 'Cancel' }).click();
  expect(readdirSync(root, { recursive: true }).sort()).toEqual(before);
  expect(readFileSync(join(root, 'main.tex'), 'utf8')).toBe(MANUSCRIPT);
});
