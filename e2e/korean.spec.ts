/** One pass through the Korean interface. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';

const out = process.env.SCREENSHOTS;

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ settings: { language: 'ko', theme } });

    test('creates, compiles and finds commands in Korean', async ({ page, app }) => {
      if (out) mkdirSync(out, { recursive: true });
      const shot = async (name: string) => {
        if (out) await page.screenshot({ path: join(out, `ko-${name}-${theme}.png`) });
      };
      await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
      await shot('welcome');
      await page.getByRole('button', { name: /새 프로젝트/ }).click();
      const dialog = page.getByRole('dialog', { name: '새 프로젝트' });
      await dialog.getByLabel('프로젝트 이름').fill(`ko-${theme}`);
      await dialog.getByLabel('만들 위치').fill(app.workspace);
      await dialog.getByRole('button', { name: '프로젝트 만들기' }).click();
      await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
      await page.getByRole('button', { name: '컴파일', exact: true }).first().click();
      await expect(page.getByTestId('build-status')).toContainText('빌드 성공', { timeout: 90_000 });
      await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
      await shot('workspace');

      // commands are found by their Korean and their English names
      await page.keyboard.press('Control+Shift+P');
      const input = page.getByRole('combobox', { name: '명령 입력' });
      for (const query of ['설정', 'Settings']) {
        await input.fill(query);
        await expect(page.getByRole('option', { name: /설정/ }).first()).toBeVisible();
      }
      await shot('palette');
      await input.fill('표 삽입');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: '표 삽입' })).toBeVisible();
      await shot('table');
    });
  });
}
