import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { audit } from '../../../e2e/axe';
import { type App, createWorkspace, expect, shot, test } from './fixtures';

// y roughly 2·exp(0.5 t); one value is missing and one is negative, which a log axis cannot show
const DECAY = 't,y,err,group\n0,2.05,0.1,a\n1,3.25,0.1,b\n2,5.50,0.2,a\n3,8.90,0.3,b\n4,14.9,0.5,a\n5,24.2,0.8,b\n6,,0.8,a\n7,-1,0.8,b\n';
const CLEAN = 't,y,err,group\n0,2.05,0.1,a\n1,3.25,0.1,b\n2,5.50,0.2,a\n3,8.90,0.3,b\n4,14.9,0.5,a\n5,24.2,0.8,b\n';

async function importData(page: Page, app: App, name: string, text: string): Promise<void> {
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(app.file(`${name}.csv`, text));
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('grid', { name: `Data of ${name}` })).toBeVisible();
}

test('figure: preview, left-out points, publish, reopen', async ({ page, app }) => {
  await createWorkspace(page, app);
  await importData(page, app, 'decay', DECAY);
  await page.getByRole('button', { name: 'New figure' }).click();
  await page.getByRole('button', { name: 'Add a series' }).click();
  const preview = page.getByRole('region', { name: 'Preview', exact: true });
  await expect(preview.getByText('Preview up to date')).toBeVisible();
  const counts = preview.getByRole('group', { name: 'Points of each series' }).getByRole('row').nth(1);
  // panel, series, drawn, missing, not finite, not positive on log, outside limits
  await expect(counts.getByRole('cell')).toHaveText(['1', '7', '1', '0', '0', '0']);

  const vertical = page.getByRole('group', { name: 'Vertical axis' });
  await vertical.getByLabel('Scale').selectOption('log');
  await expect(preview.getByRole('alert')).toContainText('log axis');
  await page.getByLabel('Points that a log axis cannot show').selectOption('exclude');
  await expect(counts.getByRole('cell')).toHaveText(['1', '6', '1', '0', '1', '0']);
  await vertical.getByLabel('Maximum').fill('20');
  await expect(counts.getByRole('cell')).toHaveText(['1', '6', '1', '0', '1', '1']);
  await vertical.getByLabel('Maximum').fill('');

  await page.getByRole('button', { name: 'Add a series' }).click();
  const second = page.getByRole('group', { name: 'Series 2' });
  await second.getByLabel('Kind').selectOption('fit');
  await second.getByLabel('Model').selectOption('exponential');
  await second.getByLabel('Rows with missing values').selectOption('exclude');
  await expect(preview.getByRole('alert')).toBeVisible(); // the exponential fit meets the negative value
  await second.getByLabel('Model').selectOption('linear');
  await vertical.getByLabel('Scale').selectOption('linear');
  await expect(preview.getByText(/Fit of series 2 in panel 1: n = 7/)).toBeVisible();
  await page.getByLabel('Subplots (rows × columns)').selectOption('1×2');
  await page.getByLabel('Panel being edited').selectOption({ label: '2' });
  await page.getByRole('button', { name: 'Add a series' }).click();
  await page.getByRole('group', { name: 'Series 1' }).getByLabel('Kind').selectOption('histogram');
  await page.getByLabel('Width (mm)').fill('170');
  await expect(preview.getByText('Preview up to date')).toBeVisible();
  await expect(preview.getByRole('img', { name: 'Preview of the figure' })).toBeVisible();
  await audit(page, 'figure designer');
  await shot(page, '30-figure');

  await preview.getByLabel('Name of the figure (identifier)').fill('growth');
  await preview.getByRole('checkbox', { name: 'svg' }).check();
  await preview.getByRole('button', { name: 'Publish' }).click();
  const explorer = page.getByRole('navigation', { name: 'Workspace contents' });
  await expect(explorer.getByRole('button', { name: /^growth Current/ })).toBeVisible();
  expect(app.read('results/figures/growth.plot.json')).toContain('"width": 170');
  expect(app.read('results/figures/growth.svg')).toContain('<svg');

  // opened again from the recorded settings
  await explorer.getByRole('button', { name: /^decay Current/ }).click();
  await explorer.getByRole('button', { name: /^growth Current/ }).click();
  await expect(page.getByLabel('Width (mm)')).toHaveValue('170');
  await expect(page.getByLabel('Name of the figure (identifier)')).toHaveValue('growth');
  await expect(page.getByText('Preview up to date')).toBeVisible();
});

test('curve fit and test: convergence, assumptions, effect sizes and n first; table and values', async ({ page, app }) => {
  await createWorkspace(page, app);
  await importData(page, app, 'growth', CLEAN);
  await page.getByRole('tab', { name: 'Analysis' }).click();
  const result = page.getByRole('region', { name: 'Result', exact: true });

  await page.getByRole('tab', { name: 'Curve fit' }).click();
  await page.getByLabel('Predictor (x)').selectOption('t');
  await page.getByLabel('Response (y)').selectOption('y');
  await page.getByRole('button', { name: 'Compute' }).click();
  await expect(result.getByRole('region', { name: 'Convergence' })).toContainText('Yes');
  await expect(result.getByRole('region', { name: 'Assumptions' })).toBeVisible();
  await audit(page, 'curve fit');
  await shot(page, '31-fit');

  await page.getByRole('tab', { name: 'Test', exact: true }).click();
  await page.getByRole('combobox', { name: 'Test', exact: true }).selectOption('t_two_sample');
  await page.getByLabel('Values').selectOption('y');
  await page.getByLabel('Group column').selectOption('group');
  await page.getByRole('button', { name: 'Compute' }).click();
  await expect(result.getByRole('region', { name: 'Observations' })).toContainText('a = 3, b = 3');
  await expect(result.getByRole('region', { name: 'Effect sizes' })).toContainText('Cohen d');
  await expect(result).not.toContainText(/significan/i);
  const headings = await result.getByRole('heading', { level: 3 }).allTextContents();
  expect(headings).toEqual(['Observations', 'Assumptions', 'Effect sizes', 'Test statistic']);
  await audit(page, 'test');
  await shot(page, '32-test');

  await result.getByRole('button', { name: 'Publish as table…' }).click();
  const table = page.getByRole('dialog', { name: 'Publish a table' });
  await table.getByLabel('Caption (optional)').fill('Groups');
  await expect(table.locator('pre')).toContainText('\\caption{Groups}');
  await audit(page, 'table');
  await shot(page, '33-table');
  await table.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(table).toBeHidden();
  await expect(page.getByRole('region', { name: 'File content' })).toContainText('\\begin{tabular}');
});

test('units and descriptions are saved, and a change from outside is not overwritten', async ({ page, app }) => {
  await createWorkspace(page, app);
  await importData(page, app, 'growth', CLEAN);
  await page.getByRole('tab', { name: 'Columns and units' }).click();
  await page.getByLabel('Unit of t').fill('s');
  await page.getByLabel('Uncertainty of y', { exact: true }).selectOption('column');
  await page.getByLabel('Uncertainty column of y').selectOption('err');
  await page.getByLabel('Description of the dataset').fill('counts over time');
  await audit(page, 'metadata');
  await shot(page, '34-metadata');
  await page.getByRole('button', { name: 'Save metadata', exact: true }).click();
  await expect.poll(() => app.read('data/metadata/growth.json')).toContain('"s"');
  await expect(page.getByRole('button', { name: 'Save metadata', exact: true })).toBeDisabled();

  await page.getByLabel('Unit of y').fill('m');
  const changed = app.read('data/metadata/growth.json').replace('counts over time', 'edited outside');
  writeFileSync(join(app.workspace, 'data/metadata/growth.json'), changed);
  await page.getByRole('button', { name: 'Save metadata', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'The metadata file changed' });
  await expect(ask).toBeVisible();
  expect(app.read('data/metadata/growth.json')).toBe(changed);
  await ask.getByRole('button', { name: 'Load the file' }).click();
  await expect(page.getByLabel('Description of the dataset')).toHaveValue('edited outside');
});

test('a file inside the workspace is registered where it is', async ({ page, app }) => {
  await createWorkspace(page, app);
  mkdirSync(join(app.workspace, 'measured'));
  writeFileSync(join(app.workspace, 'measured/run1.csv'), CLEAN);
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(join(app.workspace, 'measured/run1.csv'));
  await wizard.getByRole('checkbox', { name: /Use the file where it is/ }).check();
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('measured/run1.csv')).toBeVisible();
});

test.describe('Korean, dark', () => {
  test.use({ settings: { theme: 'dark', language: 'ko' } });
  test('new screens pass axe and worker messages are in Korean', async ({ page, app }) => {
    await expect(page.getByRole('button', { name: /새 작업 공간/ })).toBeVisible();
    await shot(page, '40-welcome-dark-ko');
    await page.getByRole('button', { name: /새 작업 공간/ }).click();
    await page.getByLabel('작업 공간 폴더').fill(app.workspace);
    await page.getByRole('button', { name: '만들기' }).click();
    await page.getByRole('button', { name: '데이터 가져오기' }).first().click();
    const wizard = page.getByRole('dialog');
    await wizard.getByLabel('데이터 파일').fill(app.file('d.csv', DECAY));
    await wizard.getByRole('button', { name: '가져오기', exact: true }).click();
    await expect(page.getByRole('gridcell', { name: '2.05' })).toBeVisible();
    await page.getByRole('tab', { name: '열과 단위' }).click();
    await audit(page, 'metadata');
    await page.getByRole('tab', { name: '분석' }).click();
    await page.getByRole('tab', { name: '검정', exact: true }).click();
    await page.getByRole('button', { name: '계산', exact: true }).click();
    await expect(page.getByRole('region', { name: '관측 수' })).toBeVisible();
    await audit(page, 'test');
    await shot(page, '41-test-dark-ko');
    await page.getByRole('button', { name: '새 그림' }).click();
    await page.getByRole('button', { name: '계열 추가' }).click();
    await page.getByRole('group', { name: '세로축' }).getByLabel('눈금').selectOption('log');
    await expect(page.getByRole('alert')).toContainText('로그 축에 0 이하인 점이 1개 있습니다');
    await page.getByLabel('로그 축에 표시할 수 없는 점').selectOption('exclude');
    await expect(page.getByText('최신 미리보기')).toBeVisible();
    await audit(page, 'figure designer');
    await shot(page, '42-figure-dark-ko');
    await page.getByRole('group', { name: '계열 1' }).getByLabel('범례 글자').fill('측정값');
    await page.waitForTimeout(1500);
    await shot(page, '43-figure-hangul');
  });
});
