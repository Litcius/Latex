/** axe-core over the main screens and dialogs in both themes, and the keyboard-only writing loop. */
import type { Page } from '@playwright/test';
import axe from 'axe-core';
import { compile, createProject, expect, goToLine, test } from './fixtures';

interface Found { id: string; help: string; nodes: string[] }

/** Third-party internals that the application cannot mark up. */
const EXCLUDE = ['.monaco-editor', '.monaco-diff-editor'];

async function audit(page: Page, screen: string): Promise<void> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe.source);
  // colours are only final once transitions have ended
  await page.waitForTimeout(250);
  const found = await page.evaluate(async (exclude) => {
    const runner = (window as unknown as { axe: typeof axe }).axe;
    const result = await runner.run({ exclude }, { resultTypes: ['violations'] });
    return result.violations.map((v): Found => ({
      id: v.id, help: v.help,
      nodes: v.nodes
        // A symbol button shows the typeset symbol, a picture; its name is the symbol's name.
        .filter((n) => !(v.id === 'label-content-name-mismatch' && n.html.includes('palette-item')))
        .slice(0, 4).map((n) => `${n.target.join(' ')} :: ${n.any[0]?.message ?? ''}`),
    })).filter((v) => v.nodes.length);
  }, EXCLUDE);
  expect.soft(found, screen).toEqual([]);
}

async function command(page: Page, title: string): Promise<void> {
  await page.keyboard.press('Control+Shift+P');
  await page.getByRole('combobox', { name: 'Type a command' }).fill(title);
  await page.keyboard.press('Enter');
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ settings: { theme }, serverFlags: ['--mock-github'] });

    test('has no axe violations on the main screens and dialogs', async ({ page, app }) => {
      test.setTimeout(240_000);
      await expect(page.getByRole('heading', { name: 'Litcius TeX' })).toBeVisible();
      await audit(page, 'welcome');
      await page.getByRole('button', { name: /New project/ }).click();
      await audit(page, 'new project');
      await page.keyboard.press('Escape');
      await createProject(page, app, `a11y-${theme}`);
      await compile(page);
      await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
      await audit(page, 'workspace');

      for (const title of [
        'Show outline', 'Search in project', 'Show references and problems check', 'Show snapshots', 'Show GitHub history',
        'Show bibliography', 'Show symbols and nomenclature', 'Show files',
      ]) {
        await command(page, title);
        await audit(page, title);
      }
      for (const title of [
        'Settings', 'Keyboard shortcuts', 'Build settings', 'Check TeX installation', 'Document statistics', 'Connect to GitHub',
      ]) {
        await command(page, title);
        await expect(page.getByRole('dialog').first()).toBeVisible();
        await audit(page, title);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      await page.keyboard.press('Control+Shift+P');
      await audit(page, 'palette');
      await page.keyboard.press('Escape');

      await goToLine(page, 12);
      for (const title of [
        'Insert table', 'Insert equation', 'Insert figure', 'Insert plot', 'Insert diagram',
      ]) {
        await command(page, title);
        await expect(page.getByRole('dialog').first()).toBeVisible();
        await page.waitForTimeout(400);
        await audit(page, title);
        await page.keyboard.press('Escape');
        if (await page.getByRole('dialog', { name: 'Discard changes?' }).isVisible()) await page.getByRole('button', { name: 'Discard' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }

      await command(page, 'Visual mode');
      await expect(page.locator('.visual-editor, [aria-label="Document blocks"]').first()).toBeVisible();
      await audit(page, 'visual mode');
      await command(page, 'Source mode');
      await command(page, 'Split mode (source and PDF)');
      await goToLine(page, 12);
      await page.keyboard.press('Enter');
      await page.keyboard.insertText('\\badcommand');
      await compile(page, 'failed');
      await audit(page, 'problems');
    });
  });
}

test('create, write, compile and fix an error with the keyboard only', async ({ page, app }) => {
  const focusOn = async (name: RegExp) => {
    const target = page.getByRole('button', { name }).first();
    for (let i = 0; i < 60; i++) {
      if (await target.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`cannot reach ${name} with Tab`);
  };
  await expect(page.getByRole('heading', { name: 'Litcius TeX' })).toBeVisible();
  await focusOn(/New project/);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Project name')).toBeFocused();
  await page.keyboard.insertText('keys');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText(app.workspace);
  await focusOn(/^Create project$/);
  await page.keyboard.press('Enter');

  // the editor takes focus when the document opens
  await expect(page.locator('.monaco-editor textarea, .monaco-editor [role=textbox]').first()).toBeFocused();
  await page.keyboard.press('Control+G');
  await page.locator('.quick-input-widget input').fill(':12');
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('\\badcommand');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('build-status')).toContainText('Build failed', { timeout: 90_000 });

  const problem = page.getByRole('button', { name: /Undefined control sequence/ }).first();
  for (let i = 0; i < 80 && !(await problem.evaluate((el) => el === document.activeElement)); i++) {
    // Ctrl+M makes Tab leave the code editor
    if (i === 0) await page.keyboard.press('Control+m');
    await page.keyboard.press('Tab');
  }
  await expect(problem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor textarea, .monaco-editor [role=textbox]').first()).toBeFocused();
  await page.keyboard.press('End');
  for (let i = 0; i < '\\badcommand'.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('build-status')).toContainText('Build success', { timeout: 90_000 });
});
