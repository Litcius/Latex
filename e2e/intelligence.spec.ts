import { compile, createProject, expect, goToLine, test } from './fixtures';

test('closes environments, finds definitions and references, and formats', async ({ page, app }) => {
  await createProject(page, app, 'smart', 'Article');
  const lines = app.read('smart/main.tex').split('\n');
  const eqref = lines.findIndex((l) => l.includes('\\eqref{eq:model}')) + 1;

  await goToLine(page, eqref);
  await page.keyboard.press('Home');
  // the arrows count from here, so the caret has to have arrived
  await expect(page.locator('.status-bar')).toContainText(`Ln ${eqref}, Col 1`);
  await page.waitForTimeout(200);
  const column = lines[eqref - 1]!.indexOf('eq:model') + 2;
  for (let i = 0; i < column; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.status-bar')).toContainText(`Ln ${eqref}, Col ${column + 1}`);
  const label = lines.findIndex((l) => l.includes('\\label{eq:model}')) + 1;
  // on a slow machine the project may still be being indexed at the first press
  await expect(async () => {
    await page.keyboard.press('F12');
    await expect(page.locator('.status-bar')).toContainText(`Ln ${label},`, { timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await page.keyboard.press('Shift+F12');
  await expect(page.getByText('References to eq:model (2)')).toBeVisible();

  await goToLine(page, lines.findIndex((l) => l.includes('\\maketitle')) + 1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\begin{quote');
  await page.keyboard.press('Escape');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('quoted');
  await expect.poll(() => app.read('smart/main.tex')).toMatch(/\\begin\{quote\}\n\s*quoted\n\\end\{quote\}/);
});

test('views images, searches the PDF, rebinds a shortcut and enters writing mode', async ({ page, app }) => {
  await createProject(page, app, 'view', 'Article');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId('import-input').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('treeitem', { name: /dot\.png/ }).click();
  await expect(page.getByRole('img', { name: 'dot.png' })).toBeVisible();

  await compile(page);
  await page.getByRole('searchbox', { name: 'Find in PDF' }).fill('Introduction');
  await expect(page.locator('.pdf-match').first()).toBeVisible();
  await expect(page.locator('.pdf-search')).toContainText('1/1');

  await page.keyboard.press('Control+Shift+P');
  await page.getByRole('combobox').fill('keyboard shortcuts');
  await page.keyboard.press('Enter');
  const change = page.getByRole('button', { name: /change shortcut for Toggle writing mode/i });
  await change.click();
  await page.keyboard.press('Control+S');
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('already used');
  await change.click();
  await page.keyboard.press('F9');
  await expect(change).toHaveText('F9');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('tab', { name: 'main.tex' }).click();
  await page.keyboard.press('F9');
  await expect(page.getByRole('button', { name: 'Exit writing mode' })).toBeVisible();
  await expect(page.locator('.pdf-view')).toHaveCount(0);
});
