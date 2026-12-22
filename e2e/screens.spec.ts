import { join } from 'node:path';
import { compile, createProject, expect, goToLine, test } from './fixtures';

const out = process.env.SCREENSHOTS;

test.describe('screenshots', () => {
  test.skip(!out, 'set SCREENSHOTS=<dir> to capture');
  for (const theme of ['light', 'dark'] as const) {
    test.describe(theme, () => {
      test.use({ settings: { theme }, serverFlags: ['--mock-github'] });
      test(`capture ${theme}`, async ({ page, app }) => {
        const shot = (name: string) => page.screenshot({ path: join(out!, `${name}-${theme}.png`) });
        await expect(page.getByRole('heading', { name: 'Litcius TeX' })).toBeVisible();
        await shot('welcome');
        await page.getByRole('button', { name: /New project/ }).click();
        await shot('new-project');
        await page.keyboard.press('Escape');
        await createProject(page, app, `paper-${theme}`, 'Article');
        await compile(page);
        await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
        await page.waitForTimeout(800);
        await shot('workspace');
        await goToLine(page, 12);
        await page.keyboard.press('Enter');
        await page.keyboard.insertText('\\badcommand');
        await compile(page, 'failed');
        await page.waitForTimeout(500);
        await shot('problems');
        await page.keyboard.press('Control+Shift+P');
        await shot('palette');
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Build settings' }).click();
        await shot('build-settings');
        await page.keyboard.press('Escape');
        await page.getByRole('tab', { name: 'Bibliography' }).click();
        await page.getByRole('button', { name: /example2024/ }).click();
        await shot('references');
        await page.getByRole('button', { name: 'Import references' }).click();
        await page.getByLabel('Or paste BibTeX').fill('@book{k, title={A Pasted Book}, author={Doe, Jo}, year={1999}, publisher={P}}');
        await page.getByRole('button', { name: 'Preview pasted text' }).click();
        await shot('import');
        await page.keyboard.press('Escape');
        await page.getByRole('tab', { name: 'Symbols and nomenclature' }).click();
        await page.getByRole('button', { name: 'Quantity or unit…' }).click();
        await shot('quantity');
        await page.keyboard.press('Escape');
        await page.getByTitle('Statistics for the whole document').click();
        await expect(page.getByTestId('stat-words')).toBeVisible();
        await shot('stats');
      });

      test(`capture GitHub ${theme}`, async ({ page, app }) => {
        const shot = (name: string) => page.screenshot({ path: join(out!, `${name}-${theme}.png`) });
        await app.rpc('mockGithubDevice', { outcome: 'pending' });
        await page.getByRole('button', { name: /Sync with GitHub/ }).click();
        await page.getByRole('button', { name: 'Sign in with GitHub' }).click();
        await expect(page.getByLabel('Sign-in code')).toBeVisible();
        await shot('github-device');
        await app.rpc('mockGithubDevice', { outcome: 'authorized' });
        await expect(page.getByText(/Signed in to GitHub as/)).toBeVisible();
        await page.getByRole('button', { name: /New project/ }).click();
        await shot('github-new-project');
        await page.keyboard.press('Escape');
        const name = `sync-${theme}`;
        await createProject(page, app, name, 'Blank');
        const state = page.getByTestId('sync-state');
        await expect(state).toContainText('Synced');
        await state.click();
        await shot('github-popover');
        await page.keyboard.press('Escape');
        const original = app.read(`${name}/main.tex`);
        await app.rpc('mockGithubPush', { repo: name, files: [{ path: 'main.tex', text: original.replace('Start writing here.', 'From the other computer.') }] });
        await goToLine(page, original.split('\n').indexOf('Start writing here.') + 1);
        await page.keyboard.insertText(' And here.');
        await page.keyboard.press('Control+S');
        await expect(state).toContainText('Sync conflict');
        await state.click();
        await page.getByRole('button', { name: 'Resolve conflicts…' }).click();
        await expect(page.locator('.conflict-dialog .diff')).toContainText('other computer');
        await page.getByLabel('Keep this computer’s version').check();
        await shot('github-conflict');
        await page.getByRole('button', { name: 'Resolve and upload' }).click();
        await expect(state).toContainText('Synced');
        await page.getByRole('tab', { name: 'GitHub history' }).click();
        await expect(page.getByRole('list', { name: 'Commits' }).getByRole('button').first()).toBeVisible();
        await shot('github-history');
      });
    });
  }
});
