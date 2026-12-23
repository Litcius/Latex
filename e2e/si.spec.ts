/** Supporting Information against the real backend, on a copy of the synthetic aerodynamics workspace. */
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from './axe';
import { expect, pdfText, ROOT, test } from './fixtures';

test('orders, previews and generates the Supporting Information, keeps an edit, and compiles it', async ({ page, app }) => {
  test.setTimeout(240_000);
  const root = join(app.workspace, 'si');
  cpSync(join(ROOT, 'protocol/fixtures/aerodynamics-synthetic'), root, { recursive: true });
  const document = join(root, 'supplementary/si.tex');
  const text = () => readFileSync(document, 'utf8');

  await page.getByRole('button', { name: /Open folder/ }).click();
  await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
  const settings = () => {
    try {
      return readFileSync(join(root, '.litcius/project.json'), 'utf8');
    } catch {
      return null;
    }
  };
  const before = settings();
  await page.getByRole('tab', { name: 'Research artifacts' }).click();
  await page.getByRole('button', { name: 'Supporting Information…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Supporting Information' });
  const order = dialog.getByRole('list', { name: 'Sections in document order' });

  // order by keyboard
  await order.getByRole('button', { name: 'Move Dataset description up' }).focus();
  await page.keyboard.press('Enter');
  await expect(order.getByRole('listitem').first()).toContainText('Dataset description');

  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByRole('region', { name: /Preview of/ })).toContainText('\\section{Dataset Description}');
  expect(() => text()).toThrow();
  await expect(dialog.getByRole('region', { name: /To be completed by you/ })).toContainText('not recorded');
  await audit(page, 'supporting information');

  await dialog.getByRole('button', { name: 'Generate' }).click();
  await expect(dialog.getByRole('region', { name: 'Sections of the document' })).toContainText('Up to date');
  expect(text().indexOf('Dataset Description')).toBeLessThan(text().indexOf('Experimental Configuration'));

  // an edit inside a region stays until the author agrees to replace it
  writeFileSync(document, text().replace('\\section{Dataset Description}', '\\section{Dataset Description}\nMY EDIT'));
  await dialog.getByRole('button', { name: 'Generate' }).click();
  await expect(dialog.getByRole('region', { name: 'Sections of the document' })).toContainText('Edited by you, kept');
  expect(text()).toContain('MY EDIT');
  await dialog.getByRole('checkbox', { name: 'Replace my edits in Dataset description' }).check();
  await dialog.getByRole('button', { name: 'Generate' }).click();
  const ask = page.getByRole('dialog', { name: 'Replace your edits?' });
  await ask.getByRole('button', { name: 'Cancel' }).click();
  expect(text()).toContain('MY EDIT');
  await dialog.getByRole('button', { name: 'Generate' }).click();
  await ask.getByRole('button', { name: 'Replace' }).click();
  await expect.poll(text).not.toContain('MY EDIT');

  await dialog.getByRole('button', { name: 'Compile it' }).click();
  await expect(page.getByTestId('build-status')).toContainText('Build success', { timeout: 90_000 });
  await expect(pdfText(page).first()).toContainText('Dataset Description', { timeout: 30_000 });
  // the settings file is as it was, and the PDF says which document it is
  expect(settings()).toBe(before);
  await expect(page.getByText('This PDF is supplementary/si.tex, not the main document.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Layout edit' })).toBeDisabled();
});
