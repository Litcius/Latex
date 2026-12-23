/** Publication snapshots against the real backend, on a copy of the synthetic aerodynamics workspace. */
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from './axe';
import { expect, ROOT, test } from './fixtures';

test('makes a snapshot, verifies it, compares it after a change and restores it into a new folder', async ({ page, app }) => {
  const root = join(app.workspace, 'pub');
  cpSync(join(ROOT, 'protocol/fixtures/aerodynamics-synthetic'), root, { recursive: true });
  const values = join(root, 'results/values/aerodynamics.values.json');

  await page.getByRole('button', { name: /Open folder/ }).click();
  await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Research artifacts' }).click();
  await page.getByRole('button', { name: 'Publication snapshots…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publication snapshots' });

  await dialog.getByLabel('Name of the snapshot').fill('submission-1');
  await dialog.getByLabel('Keep datasets by hash only').check();
  await dialog.getByRole('button', { name: 'Make snapshot' }).click();
  const detail = dialog.getByRole('region', { name: 'Snapshot submission-1' });
  await expect(detail).toContainText('kept by hash only');
  await detail.getByRole('button', { name: 'Verify' }).click();
  await expect(detail).toContainText('Every file matches the record.');
  await expect(detail).toContainText('not proof');
  await audit(page, 'publication snapshot');

  writeFileSync(values, readFileSync(values, 'utf8').replace('"0.1040"', '"0.0987"'));
  await detail.getByRole('button', { name: 'Show differences' }).click();
  await expect(detail).toContainText('0.0987');
  await expect(detail).toContainText('This describes what changed');

  await detail.getByLabel('Create inside folder').fill(app.workspace);
  await detail.getByLabel('Name of the new folder').fill('frozen');
  await detail.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(detail).toContainText('Restored');
  const copy = join(app.workspace, 'frozen/results/values/aerodynamics.values.json');
  expect(existsSync(copy)).toBe(true);
  expect(readFileSync(copy, 'utf8')).toContain('"0.1040"');
  expect(readFileSync(values, 'utf8')).toContain('"0.0987"');
});
