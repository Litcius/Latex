import { audit } from '../../../e2e/axe';
import { expect, createWorkspace, shot, test } from './fixtures';

for (const [theme, language] of [['light', 'en'], ['dark', 'ko']] as const) {
  test.describe(`${theme} ${language}`, () => {
    test.use({ settings: { theme, language } });
    const say = (en: string, ko: string) => (language === 'en' ? en : ko);

    test('screens pass axe', async ({ page, app }) => {
      await audit(page, 'welcome');
      await page.getByRole('button', { name: new RegExp(say('New workspace', '새 작업 공간')) }).click();
      await audit(page, 'create dialog');
      await page.getByLabel(say('Workspace folder', '작업 공간 폴더')).fill(app.workspace);
      await page.getByRole('button', { name: say('Create', '만들기') }).click();
      await page.getByRole('button', { name: say('Import data', '데이터 가져오기') }).first().click();
      const wizard = page.getByRole('dialog');
      await wizard.getByLabel(say('Data file', '데이터 파일')).fill(app.file('d.csv', 'x,y,note\n1,2.1,a\n2,3.9,\n3,6.2,c\n4,7.8,d\n'));
      await expect(wizard.getByRole('button', { name: say('Import', '가져오기'), exact: true })).toBeEnabled();
      await audit(page, 'import');
      await wizard.getByRole('button', { name: say('Import', '가져오기'), exact: true }).click();
      await expect(page.getByRole('gridcell', { name: '2.1' })).toBeVisible();
      await audit(page, 'data');
      await shot(page, `20-data-${theme}-${language}`);
      await page.getByRole('tab', { name: say('Analysis', '분석') }).click();
      await page.getByRole('tab', { name: say('Regression', '회귀') }).click();
      await page.getByRole('button', { name: say('Compute', '계산'), exact: true }).click();
      await expect(page.getByRole('img')).toBeVisible();
      await audit(page, 'regression');
      await shot(page, `21-regression-${theme}-${language}`);
      await page.getByRole('button', { name: say('Publish…', '게시…'), exact: true }).click();
      await page.getByRole('dialog').getByRole('checkbox').nth(2).check();
      await expect(page.getByRole('dialog').locator('pre').first()).toBeVisible();
      await audit(page, 'publish');
      await shot(page, `22-publish-${theme}-${language}`);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: say('New pipeline', '새 파이프라인') }).click();
      await page.getByRole('button', { name: say('Add step', '단계 추가') }).click();
      await audit(page, 'pipeline');
      await shot(page, `23-pipeline-${theme}-${language}`);
    });
  });
}

test('keyboard alone reaches the workspace actions and dialogs', async ({ page, app }) => {
  await createWorkspace(page, app);
  const importButton = page.getByRole('navigation').getByRole('button', { name: 'Import data' });
  await importButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByLabel('Data file')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(importButton).toBeFocused();
});
