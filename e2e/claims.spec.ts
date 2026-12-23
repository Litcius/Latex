/** Claims and change impact on a copy of the synthetic aerodynamics workspace. */
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { audit } from './axe';
import { expect, goToLine, ROOT, test } from './fixtures';

const CLAIM = 'The lift slope is 0.1040 per degree.';
const MANUSCRIPT = [
  '\\documentclass{article}', '\\usepackage{graphicx}', '\\begin{document}', '\\section{Results}', 'An introduction.', '',
  CLAIM, '', '\\input{results/tables/lift_coefficients.tex}', '', '\\end{document}', '',
].join('\n');

const command = async (page: Page, title: string) => {
  await page.keyboard.press('Control+Shift+P');
  await page.getByRole('combobox', { name: 'Type a command' }).fill(title);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
};
const shot = async (page: Page, name: string, theme: string) => {
  if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, `${name}-${theme}.png`) });
};

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ settings: { theme } });

    test('links a passage, sees what a new value affects, reviews it and recovers a lost marker', async ({ page, app }) => {
      test.setTimeout(240_000);
      const root = join(app.workspace, 'claims');
      cpSync(join(ROOT, 'protocol/fixtures/aerodynamics-synthetic'), root, { recursive: true });
      const main = join(root, 'manuscript/main.tex');
      writeFileSync(main, MANUSCRIPT);
      const saved = () => readFileSync(main, 'utf8');

      await page.getByRole('button', { name: /Open folder/ }).click();
      await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
      await page.keyboard.press('Enter');
      await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
      await page.getByRole('tab', { name: 'Impact and claims' }).click();
      const panel = page.getByRole('tabpanel', { name: 'Impact and claims' });
      await expect(panel).toContainText('No text is linked to evidence yet.');

      // link the paragraph at the cursor to one value
      await goToLine(page, 7);
      await page.keyboard.press('Control+Alt+K');
      const dialog = page.getByRole('dialog', { name: 'Link to evidence' });
      await expect(dialog.locator('blockquote')).toHaveText(CLAIM);
      await dialog.getByRole('checkbox', { name: /aerodynamics-values|Aerodynamics values/i }).check();
      await dialog.getByRole('combobox', { name: /Value of/ }).selectOption('LiftCurveSlope');
      await audit(page, 'link dialog');
      await dialog.getByRole('button', { name: 'Link', exact: true }).click();
      await expect.poll(saved).toContain('%litcius:begin:');
      await expect(panel.getByRole('region', { name: 'Unchanged' })).toContainText(CLAIM);
      await expect(page.locator('.claim-gutter').first()).toBeVisible();
      const marked = saved();
      expect(marked.replace(/(%litcius:begin:\S+\n)| %litcius:end:\S+/g, '')).toBe(MANUSCRIPT);

      // creating is one undo step, redo brings it back
      await page.locator('.monaco-editor .view-lines').first().click();
      await page.keyboard.press('Control+Z');
      await expect.poll(saved).toBe(MANUSCRIPT);
      // the record that undo cannot reach says where it came from, and offers removal first
      await panel.getByRole('region', { name: 'Marker needs recovery first' }).getByTestId('claim-row').click();
      await expect(panel).toContainText('This link was undone.');
      await expect(panel.getByRole('button', { name: 'Remove the leftover record' })).toBeVisible();
      await audit(page, 'undone link');
      await panel.getByRole('button', { name: 'Back to all claims' }).click();
      await page.locator('.monaco-editor .view-lines').first().click();
      await page.keyboard.press('Control+Y');
      await expect.poll(saved).toBe(marked);

      // Visual mode shows the link and not the markers
      await command(page, 'Visual mode');
      const visual = page.getByTestId('visual-editor');
      await expect(visual.getByRole('button', { name: 'Linked to evidence. Show the claim.' })).toBeVisible();
      await expect(visual).not.toContainText('litcius');
      await audit(page, 'visual with a claim');
      await shot(page, 'claims-visual', theme);
      await command(page, 'Source mode');

      // the text of the claim changes: it asks for review until the user marks it
      const reworded = marked.replace('per degree', 'for each degree');
      writeFileSync(main, reworded);
      const detail = panel.getByRole('region', { name: 'Claim', exact: true });
      const mark = detail.getByRole('button', { name: 'Mark as reviewed' });
      await panel.getByRole('region', { name: 'Review required' }).getByTestId('claim-row').click({ timeout: 30_000 });
      await expect(detail).toContainText('the text of the claim changed');
      await mark.click();
      await expect(detail).toContainText('Last reviewed');
      await expect(mark).toHaveCount(0);
      expect(saved()).toBe(reworded);
      await detail.getByRole('button', { name: 'Back to all claims' }).click();

      // the analysis writes another value
      const values = join(root, 'results/values/aerodynamics.values.json');
      writeFileSync(values, readFileSync(values, 'utf8').replace('"0.1040"', '"0.0987"'));
      const conflicting = panel.getByRole('region', { name: 'Evidence conflicting' });
      await expect(conflicting).toContainText('for each degree', { timeout: 30_000 });
      const affected = panel.getByTestId('impact-aerodynamics-values');
      // the fixture was not published by a tool, so no previous generation exists, and it says so
      await expect(affected).toContainText('The previous generation was not kept');
      await audit(page, 'impact and review list');
      await shot(page, 'claims-impact', theme);
      await conflicting.getByTestId('claim-row').click();
      await expect(detail).toContainText('0.1040 \u00b1 2.1e-04 deg^-1');
      await expect(detail).toContainText('0.0987');
      await expect(mark).toHaveCount(0);
      await audit(page, 'claim detail');
      await shot(page, 'claims-detail', theme);

      // someone removes the end marker: recovery is offered, nothing moves by itself
      writeFileSync(main, reworded.replace(/ %litcius:end:\S+/, ''));
      await detail.getByRole('button', { name: 'Back to all claims' }).click();
      await panel.getByRole('button', { name: 'Refresh' }).click();
      const recovery = panel.getByRole('region', { name: 'Marker needs recovery first' });
      await expect(recovery).toContainText('0.1040', { timeout: 30_000 });
      await recovery.getByTestId('claim-row').click();
      await expect(detail).toContainText('One of the two markers is gone.');
      await audit(page, 'marker recovery');
      // the text has changed since it was linked, so the user selects it
      await goToLine(page, 8);
      await detail.getByRole('button', { name: 'Link the selected text instead' }).click();
      await page.getByRole('dialog', { name: 'Restore the link' }).getByRole('button', { name: 'Restore the link' }).click();
      await expect.poll(saved).toBe(reworded);
    });
  });
}
