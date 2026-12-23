import { createWorkspace, expect, shot, test } from './fixtures';

// 201,000 rows of 10 columns: just over the 2,000,000 cells that open without asking.
const DATA = `${Array.from({ length: 10 }, (_, j) => `c${j}`).join(',')}\n${Array.from({ length: 201_000 }, (_, i) => Array.from({ length: 10 }, (__, j) => i + j).join(',')).join('\n')}\n`;

test('a table over the usual size is opened only after the user agrees', async ({ page, app }) => {
  test.setTimeout(400_000);
  await createWorkspace(page, app);
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  const importButton = wizard.getByRole('button', { name: 'Import', exact: true });
  await wizard.getByLabel('Data file').fill(app.file('large.csv', DATA));
  await expect(wizard.getByText('2,010,000 cells')).toBeVisible({ timeout: 120_000 });
  await expect(wizard.getByText(/Estimated memory/)).toBeVisible();
  await expect(importButton).toBeDisabled();
  await shot(page, '52-large-table');
  await wizard.getByRole('button', { name: 'Open the large table' }).click();
  await expect(importButton).toBeEnabled({ timeout: 120_000 });
  await importButton.click();
  await expect(page.getByRole('grid', { name: 'Data of large' }).getByRole('gridcell').first()).toBeVisible({ timeout: 200_000 });

  await page.getByRole('button', { name: 'New figure' }).click();
  await page.getByRole('button', { name: 'Add a series' }).click({ timeout: 200_000 });

  // too many points for a scatter: a density is offered, not chosen for the user
  await page.getByRole('button', { name: 'Show as point density' }).click({ timeout: 200_000 });
  await expect(page.getByText('Preview up to date')).toBeVisible({ timeout: 200_000 });
  await expect(page.getByRole('checkbox', { name: 'pgfplots' })).toHaveCount(0);
  await shot(page, '53-density');
});
