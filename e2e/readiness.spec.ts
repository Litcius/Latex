/** "Check before submitting" against the real backend: a broken reference leads to its line. */
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from './axe';
import { expect, ROOT, test } from './fixtures';

test('lists what is wrong before submitting and leads to the place', async ({ page, app }) => {
  const root = join(app.workspace, 'check');
  cpSync(join(ROOT, 'protocol/fixtures/aerodynamics-synthetic'), root, { recursive: true });
  const main = join(root, 'manuscript/main.tex');
  writeFileSync(main, readFileSync(main, 'utf8').replace('\\end{document}', 'See Figure~\\ref{fig:nowhere}.\n\\end{document}'));

  await page.getByRole('button', { name: /Open folder/ }).click();
  await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Research artifacts' }).click();
  await page.getByRole('button', { name: 'Check before submitting…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Check before submitting' });
  await expect(dialog).toContainText('compiles nothing');
  const errors = dialog.getByRole('region', { name: 'Errors' });
  await expect(errors).toContainText('there is no label fig:nowhere');
  await expect(dialog).toContainText('whether anything is scientifically right');
  await audit(page, 'check before submitting');
  await errors.getByRole('listitem').filter({ hasText: 'fig:nowhere' }).getByRole('button', { name: /^Go to manuscript\/main\.tex:/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('fig:nowhere');
});
