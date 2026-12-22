import { expect, createWorkspace, shot, test } from './fixtures';

const DATA = 'alpha,cl,cl_err\n-2,-0.10,0.02\n0,0.12,0.02\n2,0.33,0.02\n4,0.55,0.02\n6,0.78,0.03\n8,0.95,0.03\n10,,0.03\n';

test('import, pipeline, regression, publish, new raw version, stale, regenerate', async ({ page, app }) => {
  const source = app.file('lift.csv', DATA);
  await expect(page.getByRole('heading', { name: /Litcius Data Analysis/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /New workspace/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Open a workspace/ })).toBeVisible();
  await shot(page, '01-welcome');
  await createWorkspace(page, app);

  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await expect(wizard.getByText('never changed')).toBeVisible();
  await wizard.getByLabel('Data file').fill(source);
  await expect(wizard.getByLabel('Delimiter (proposed)')).toHaveValue(',');
  await wizard.getByLabel('Unit of alpha').fill('deg');
  await wizard.getByLabel('Uncertainty of cl', { exact: true }).selectOption('column');
  await wizard.getByLabel('Uncertainty column of cl').selectOption('cl_err');
  await shot(page, '02-import');
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();

  const grid = page.getByRole('grid', { name: 'Data of lift' });
  await expect(grid.getByRole('gridcell', { name: '-0.10' })).toBeVisible();
  await expect(grid.getByRole('gridcell', { name: 'missing' })).toBeVisible();
  // the grid is one tab stop with the arrow keys moving the cell
  await grid.focus();
  await page.keyboard.press('Control+End');
  await expect(grid).toHaveAttribute('aria-activedescendant', /-6-2$/);
  expect(app.read('data/raw/lift.csv')).toBe(DATA);
  await shot(page, '03-data');

  await page.getByRole('button', { name: 'New pipeline' }).click();
  await page.getByLabel('Name of the pipeline').fill('clean');
  await page.getByLabel('Operation').selectOption('missing');
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByLabel('Operation').selectOption('filter');
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByLabel('Keep rows where').fill('alpha <= 6');
  await page.getByRole('button', { name: 'Move step 2 up' }).click();
  await page.getByRole('button', { name: 'Move step 1 down' }).click();
  await page.getByRole('button', { name: 'Save pipeline' }).click();
  await expect(page.getByRole('heading', { name: 'Pipeline clean' })).toBeVisible();
  await page.getByLabel('Name of the processed dataset').fill('linear');
  await page.getByRole('button', { name: 'Run pipeline' }).click();
  const first = page.getByRole('listitem', { name: /Step 1: Missing values/ });
  await expect(first.getByText('7 rows in, 6 rows out')).toBeVisible();
  await expect(page.getByRole('listitem', { name: /Step 2: Filter rows/ }).getByText('6 rows in, 5 rows out')).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Processed data' })).toHaveAttribute('aria-rowcount', '6');
  await first.getByRole('button', { name: 'Show row 7 of the input' }).click();
  await expect(page.getByRole('grid', { name: 'Input data' })).toHaveAttribute('aria-activedescendant', /-6-0$/);
  await shot(page, '04-pipeline');

  // a disabled step stays in the file and does nothing
  await page.getByRole('listitem', { name: /Step 2/ }).getByLabel('Enabled').uncheck();
  await page.getByRole('button', { name: 'Save pipeline' }).click();
  await expect.poll(() => app.read('analysis/pipelines/clean.json')).toContain('"enabled": false');
  await page.getByRole('listitem', { name: /Step 2/ }).getByLabel('Enabled').check();
  await page.getByRole('button', { name: 'Save pipeline' }).click();
  await page.getByRole('button', { name: 'Run pipeline' }).click();

  const explorer = page.getByRole('navigation', { name: 'Workspace contents' });
  await explorer.getByRole('button', { name: /^linear Current/ }).click();
  await page.getByRole('tab', { name: 'Analysis' }).click();
  await page.getByRole('tab', { name: 'Regression' }).click();
  await page.getByLabel('Predictor (x)').selectOption('alpha');
  await page.getByLabel('Response (y)').selectOption('cl');
  await page.getByRole('button', { name: 'Compute' }).click();
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result.getByRole('rowheader', { name: 'alpha' })).toBeVisible();
  await expect(result.getByText('Assumptions')).toBeVisible();
  await expect(result.getByRole('img', { name: /Residual plot of 5 rows/ })).toBeVisible();
  await expect(result).not.toContainText(/significant (effect|result)|\*\*/);
  await shot(page, '05-regression');

  await page.getByRole('button', { name: 'Publish…' }).click();
  const publish = page.getByRole('dialog', { name: 'Publish results' });
  await publish.getByLabel('coefficient:alpha', { exact: true }).check();
  const macro = publish.getByLabel('Macro name of coefficient:alpha');
  await macro.fill('slope2');
  await expect(publish.getByText('only the letters A to Z')).toBeVisible();
  await expect(publish.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await macro.fill('liftSlope');
  await expect(publish.getByRole('region', { name: 'results/values/linear-fit.tex' })).toContainText('\\newcommand{\\liftSlope}');
  await shot(page, '06-publish');
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(publish).toBeHidden();
  await expect(page.getByRole('region', { name: 'File content' })).toContainText('liftSlope');
  const before = app.read('results/values/linear-fit.tex');
  await shot(page, '07-result');

  await explorer.getByRole('button', { name: /^lift Current/ }).click();
  await page.getByRole('button', { name: 'Import new version…' }).click();
  const again = page.getByRole('dialog', { name: 'Import a new version of lift' });
  await again.getByLabel('Data file').fill(app.file('lift-2.csv', DATA.replace('6,0.78', '6,0.88')));
  await again.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(explorer.getByRole('button', { name: /^linear Stale/ })).toBeVisible();
  await expect(page.getByText(/need attention/)).toBeVisible();
  expect(app.read('results/values/linear-fit.tex')).toBe(before);
  await shot(page, '08-stale');

  await page.getByRole('button', { name: 'Regenerate all' }).click();
  await expect(page.getByText('Everything is current')).toBeVisible();
  expect(app.read('results/values/linear-fit.tex')).not.toBe(before);
  expect(app.read('data/raw/lift.csv')).toBe(DATA);
});
