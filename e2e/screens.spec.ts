import { join } from 'node:path';
import { compile, createProject, expect, goToLine, test } from './fixtures';

const out = process.env.SCREENSHOTS;

test.describe('screenshots', () => {
  test.skip(!out, 'set SCREENSHOTS=<dir> to capture');
  for (const theme of ['light', 'dark'] as const) {
    test.describe(theme, () => {
      test.use({ settings: { theme } });
      test(`capture ${theme}`, async ({ page, app }) => {
        const shot = (name: string) => page.screenshot({ path: join(out!, `${name}-${theme}.png`) });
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
      });
    });
  }
});
