/** "Cite from Zotero" against the real backend and the fake Zotero (no real Zotero). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from './axe';
import { compile, createProject, expect, goToLine, test } from './fixtures';

test.use({ serverFlags: ['--mock-zotero'] });

test('cites from Zotero in source and visual mode and updates entries after asking', async ({ page, app }) => {
  const root = join(app.workspace, 'cite');
  mkdirSync(root);
  writeFileSync(join(root, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nAs shown before\n\nSecond paragraph\n\\end{document}\n');

  await page.getByRole('button', { name: /Open folder/ }).click();
  await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
  await page.keyboard.press('Enter');
  const code = page.locator('.monaco-editor .view-lines').first();
  await expect(code).toBeVisible();

  // a new entry, in a project that had no .bib
  await goToLine(page, 3);
  await page.keyboard.press('Control+Alt+C');
  const dialog = page.getByRole('dialog', { name: 'Cite from Zotero' });
  const search = dialog.getByRole('combobox', { name: 'Search Zotero' });
  await expect(search).toBeFocused();
  await search.fill('lift');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await audit(page, 'cite from zotero');
  // Enter that ends a composition is the input method's
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await expect(dialog).toBeVisible();
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(code).toContainText('\\cite{kim2019lift}');
  await expect.poll(() => app.read('cite/references.bib')).toContain('litcius-zotero');

  // one undo takes back the text
  await code.click();
  await page.keyboard.press('Control+Z');
  await expect(code).not.toContainText('\\cite');
  await page.keyboard.press('Control+Y');
  await expect(code).toContainText('\\cite{kim2019lift}');

  // two at once, found by a Hangul title, joining the citation at the cursor
  await goToLine(page, 3);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Control+Alt+C');
  await search.fill('항력');
  await expect(dialog.getByRole('option')).toContainText(['항력 계수 측정']);
  await search.press('Shift+Enter');
  await search.fill('Boundary');
  await expect(dialog.getByRole('option')).toContainText(['Boundary layers']);
  await search.press('Shift+Enter');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(code).toContainText(/\\cite\{kim2019lift,[^,}]+,[^,}]+\}/);

  // visual mode
  await page.keyboard.press('Control+Alt+Shift+V');
  await page.getByText('Second paragraph').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Alt+C');
  await search.fill('lift');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(() => app.read('cite/main.tex')).toMatch(/Second paragraph\\cite\{kim2019lift\}/);

  // update: the difference first, then only what is chosen
  await app.rpc('mockZoteroSet', { title: { itemKey: 'AAAA1111', title: 'Lift of a thick aerofoil' } });
  await page.getByRole('tab', { name: 'Bibliography' }).click();
  const section = page.getByRole('region', { name: 'Zotero' });
  await expect(section).toContainText('Zotero is connected.');
  await section.getByRole('button', { name: 'Update from Zotero' }).click();
  const update = page.getByRole('dialog', { name: 'Update from Zotero' });
  await expect(update).toContainText('changed in Zotero');
  await expect(update).toContainText('thick aerofoil');
  expect(await app.read('cite/references.bib')).not.toContain('thick');
  await audit(page, 'update from zotero');
  await update.getByRole('button', { name: 'Replace chosen entries' }).click();
  await expect.poll(() => app.read('cite/references.bib')).toContain('thick aerofoil');

  // not running: what to do
  await app.rpc('mockZoteroSet', { mode: 'off' });
  await section.getByRole('button', { name: 'Check again' }).click();
  await expect(section).toContainText('Start Zotero');
});

test('adds to an existing bibliography without touching it, and keeps edits', async ({ page, app }) => {
  await createProject(page, app, 'paper');
  const template = app.read('paper/references.bib');
  // the author's own entry, oddly laid out, with the DOI of a Zotero item
  const own = `${template}\n% my notes\n@Article{ handLift ,\n     title={Hand written lift},   author={Kim, A.},\n journal={Notes}, year = 2019,\n     doi = {https://doi.org/10.5555/LIFT}}\n`;
  writeFileSync(join(app.workspace, 'paper/references.bib'), own);
  const main = app.read('paper/main.tex');
  const line = main.split('\n').findIndex((l) => l === '\\label{sec:intro}') + 1;
  const dialog = page.getByRole('dialog', { name: 'Cite from Zotero' });
  const cite = async (query: string) => {
    await page.keyboard.press('Control+Alt+C');
    await dialog.getByRole('combobox', { name: 'Search Zotero' }).fill(query);
    await expect(dialog.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
  };

  // a new entry is appended; every earlier byte stays
  await goToLine(page, line);
  await cite('Boundary');
  await expect.poll(() => app.read('paper/references.bib')).toContain('litcius-zotero');
  const added = app.read('paper/references.bib');
  expect(added.startsWith(own)).toBe(true);
  const key = /@article\{([^,\s]+),[^@]*litcius-zotero/.exec(added)![1]!;
  const cited = main.replace('\\label{sec:intro}', `$&\\citep{${key}}`);
  await expect.poll(() => app.read('paper/main.tex')).toBe(cited);

  // the same DOI is already there: that entry is cited and the file is not written
  await goToLine(page, line);
  await cite('Lift of');
  await expect.poll(() => app.read('paper/main.tex')).toContain(`\\citep{${key}}\\citep{handLift}`);
  expect(app.read('paper/references.bib')).toBe(added);

  await compile(page);
  await expect(page.locator('.pdf-view')).toContainText('Boundary layers');
  await expect(page.locator('.pdf-view')).toContainText('Hand written lift');

  // the author edits the added entry, then it changes in Zotero too
  const edited = added.replace('{Boundary layers}', '{Boundary layers, my wording}');
  expect(edited).not.toBe(added);
  writeFileSync(join(app.workspace, 'paper/references.bib'), edited);
  await page.keyboard.press('Control+P');
  await page.getByRole('combobox').fill('references.bib');
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('my wording');
  await app.rpc('mockZoteroSet', { title: { itemKey: 'CCCC3333', title: 'Boundary layers, second edition' } });
  await page.getByRole('tab', { name: 'Bibliography' }).click();
  await page.getByRole('region', { name: 'Zotero' }).getByRole('button', { name: 'Update from Zotero' }).click();
  const update = page.getByRole('dialog', { name: 'Update from Zotero' });
  await expect(update).toContainText('you edited this entry');
  const tick = update.getByRole('checkbox');
  await expect(tick).not.toBeChecked();
  const replace = update.getByRole('button', { name: 'Replace chosen entries' });
  await expect(replace).toBeDisabled();
  expect(app.read('paper/references.bib')).toBe(edited);
  await tick.check();
  await replace.click();
  await expect.poll(() => app.read('paper/references.bib')).toContain('second edition');
  const replaced = app.read('paper/references.bib');
  expect(replaced.startsWith(own)).toBe(true);
  expect(replaced).not.toContain('my wording');
});

test('uses the biblatex format and command in a biblatex project', async ({ page, app }) => {
  const root = join(app.workspace, 'blx');
  mkdirSync(root);
  writeFileSync(join(root, 'main.tex'), '\\documentclass{article}\n\\usepackage{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}\nSee\n\\printbibliography\n\\end{document}\n');
  const own = '@book{mine, title = {Mine}, author = {Me, A.}, date = {2001}}\n';
  writeFileSync(join(root, 'refs.bib'), own);
  await page.getByRole('button', { name: /Open folder/ }).click();
  await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
  await page.keyboard.press('Enter');
  await goToLine(page, 5);
  await page.keyboard.press('Control+Alt+C');
  const dialog = page.getByRole('dialog', { name: 'Cite from Zotero' });
  await dialog.getByRole('combobox', { name: 'Search Zotero' }).fill('Boundary');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect.poll(() => app.read('blx/main.tex')).toMatch(/See\\autocite\{[^},]+\}\n/);
  const bib = app.read('blx/refs.bib');
  expect(bib.startsWith(own)).toBe(true);
  expect(bib).toContain('group:42/CCCC3333/biblatex/');
});
