import { expect, createWorkspace, shot, test } from './fixtures';

test('an invalid CSV is explained by line and nothing is imported unasked', async ({ page, app }) => {
  const source = app.file('bad.csv', 'a,b\n1,2\n3,4,5\n5,6\nx,8\n7,9\n8,1\n9,2\n10,3\n11,4\n12,5\n13,6\n');
  await createWorkspace(page, app);
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(source);
  await expect(wizard.getByRole('alert')).toContainText(/Lines: 3/);
  await expect(wizard.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await shot(page, '09-bad-rows');
  await wizard.getByLabel('Rows with a wrong number of fields').selectOption('exclude');
  await expect(wizard.getByText('Ambiguous')).toBeVisible();
  await expect(wizard.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await shot(page, '10-ambiguous');
  await wizard.getByLabel(/I have checked the proposals/).check();
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Data of bad' })).toBeVisible();
});

test('an import can be cancelled and leaves nothing behind', async ({ page, app }) => {
  const header = Array.from({ length: 40 }, (_, i) => `c${i}`).join(',');
  const row = Array.from({ length: 40 }, (_, i) => `${i}.25`).join(',');
  const source = app.file('big.csv', `${header}\n${`${row}\n`.repeat(40_000)}`);
  await createWorkspace(page, app);
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(source);
  await wizard.getByRole('button', { name: 'Import', exact: true }).click({ timeout: 60_000 });
  // the dialog is in front of the status bar; closing it leaves the operation running
  await wizard.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel Import big' }).click();
  await expect(page.getByRole('log')).toContainText('Import big: cancelled');
  await expect(page.getByText('No datasets yet')).toBeVisible();
});

test.describe('without Python', () => {
  test.use({ python: false });
  test('says so and offers to choose an interpreter', async ({ page, app }) => {
    await expect(page.getByRole('alert')).toContainText('Python runtime is not available');
    await expect(page.getByRole('button', { name: 'Choose the Python interpreter' })).toBeVisible();
    await shot(page, '11-no-python');
    await createWorkspace(page, app);
    await expect(page.getByRole('alert')).toContainText('Python runtime is not available');
  });
});
