/** The table, equation and figure builders against the real devserver and pdflatex. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import type { Locator, Page } from '@playwright/test';
import { compile, createProject, expect, goToLine, pdfText, type Server, test } from './fixtures';

const lineOf = (text: string, needle: string) => text.split('\n').findIndex((l) => l.includes(needle)) + 1;

/** A solid RGB PNG, optionally with a resolution. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const crc = (buffer: Buffer) => {
    let c = ~0;
    for (const byte of buffer) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => line));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.LITCIUS_SHOTS;
  if (!dir) return;
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({ path: join(dir, `${name}-${theme}.png`) });
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
}

/** The file once autosave has written what the editor holds. */
async function saved(page: Page, app: Server, file: string): Promise<string> {
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved');
  return app.read(file);
}

async function openBlank(page: Page, app: Server, name: string): Promise<{ file: string; original: string }> {
  await createProject(page, app, name, 'Blank');
  const file = `${name}/main.tex`;
  await goToLine(page, lineOf(app.read(file), '\\begin{document}'));
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Body text.\n');
  const original = await saved(page, app, file);
  return { file, original };
}

const insert = async (page: Page, what: RegExp) => {
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: what }).click();
};
const editVisually = async (page: Page, line: number) => {
  await goToLine(page, line);
  await page.keyboard.press('Control+Alt+V');
};
const cell = (dialog: Locator, ref: string) => dialog.getByRole('gridcell', { name: new RegExp(`^${ref}(:|,)`) });
async function setCell(dialog: Locator, ref: string, text: string): Promise<void> {
  await cell(dialog, ref).dblclick();
  const input = dialog.getByRole('textbox', { name: `Content of ${ref}` });
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toBeHidden();
}
async function select(dialog: Locator, from: string, to: string): Promise<void> {
  await cell(dialog, from).click();
  await cell(dialog, to).click({ modifiers: ['Shift'] });
}
const undo = async (page: Page) => {
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+Z');
};

test('creates a complex table visually, reopens it and changes only what was edited', async ({ page, app }) => {
  const { file, original } = await openBlank(page, app, 'tables');
  await insert(page, /Insert table/);
  const dialog = page.getByRole('dialog', { name: 'Insert table' });
  await dialog.getByRole('button', { name: 'Insert row below' }).click();
  await setCell(dialog, 'A1', 'Method');
  await setCell(dialog, 'B1', 'Results');
  await setCell(dialog, 'B2', 'Accuracy');
  await setCell(dialog, 'C2', 'Loss $\\mathcal{L}$');
  await setCell(dialog, 'A3', 'Baseline');
  await setCell(dialog, 'B3', '0.81');
  await setCell(dialog, 'C3', '$\\alpha^2 + \\beta$');
  // typing over a selected cell, then moving on with Tab
  await cell(dialog, 'A4').click();
  await page.keyboard.type('Ours');
  await page.keyboard.press('Tab');
  await page.keyboard.type('0.93');
  await page.keyboard.press('Enter');
  await select(dialog, 'B1', 'C1');
  await dialog.getByRole('button', { name: 'Merge selected cells' }).click();
  await select(dialog, 'A1', 'A2');
  await dialog.getByRole('button', { name: 'Merge selected cells' }).click();
  await dialog.getByLabel('Header rows').fill('2');
  await select(dialog, 'A1', 'C2');
  await page.keyboard.press('Control+b');
  await dialog.getByLabel('Caption', { exact: true }).fill('Results on the test set');
  await dialog.getByLabel('Label').fill('tab:results');
  await cell(dialog, 'B4').click();
  await dialog.getByLabel('Cell colour').selectOption('gray!20');
  await expect(dialog.getByTestId('builder-packages')).toContainText('multirow');
  await expect(dialog.getByTestId('builder-source')).toContainText('\\multicolumn{2}');
  await shot(page, 'table');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(dialog).toBeHidden();

  const created = await saved(page, app, file);
  for (const part of ['\\usepackage{booktabs}', '\\usepackage{multirow}', '\\usepackage{colortbl}', '\\multirow{2}{*}{\\textbf{Method}}', '\\label{tab:results}', '\\midrule']) {
    expect(created).toContain(part);
  }
  await compile(page);
  await expect(pdfText(page).first()).toContainText('Baseline');
  await expect(page.getByText(/Edit table visually/)).toBeVisible();

  // one undo step takes out the table and its packages
  await undo(page);
  expect(await saved(page, app, file)).toBe(original);
  await page.keyboard.press('Control+Y');
  expect(await saved(page, app, file)).toBe(created);

  // reopen and apply without changes: nothing moves
  await editVisually(page, lineOf(created, 'Baseline'));
  const again = page.getByRole('dialog', { name: 'Edit table' });
  await expect(cell(again, 'A3')).toContainText('Baseline');
  await again.getByRole('button', { name: 'Apply changes' }).click();
  await expect(again).toBeHidden();
  expect(await saved(page, app, file)).toBe(created);

  await page.getByText(/Edit table visually/).click();
  await setCell(again, 'B3', '0.82');
  await again.getByRole('button', { name: 'Apply changes' }).click();
  await expect(again).toBeHidden();
  expect(await saved(page, app, file)).toBe(created.replace('0.81', '0.82'));
  await compile(page);
  await expect(pdfText(page).first()).toContainText('0.82');
});

test('builds a longtable with a repeated header and a tabularx with X and S columns', async ({ page, app }) => {
  const { file } = await openBlank(page, app, 'long');
  await insert(page, /Insert table/);
  const dialog = page.getByRole('dialog', { name: 'Insert table' });
  await setCell(dialog, 'A1', 'Item');
  await setCell(dialog, 'B1', 'Value');
  await setCell(dialog, 'B2', '12.5');
  await dialog.getByLabel('Environment').selectOption('longtable');
  await dialog.getByLabel('Caption', { exact: true }).fill('A long one');
  await cell(dialog, 'B1').click();
  await dialog.getByLabel('Column B type').selectOption('S');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const source = await saved(page, app, file);
  expect(source).toContain('\\endfirsthead');
  expect(source).toContain('\\endhead');
  expect(source).toContain('{Value}');
  await compile(page);

  await editVisually(page, lineOf(source, '12.5'));
  const edit = page.getByRole('dialog', { name: 'Edit table' });
  // the repeated header is shown once
  await expect(edit.getByRole('gridcell', { name: /Item/ })).toHaveCount(1);
  await setCell(edit, 'A1', 'Name');
  await edit.getByRole('button', { name: 'Apply changes' }).click();
  expect(await saved(page, app, file)).toBe(source.replaceAll('Item', 'Name'));
});

test('leaves an unsupported table to the source editor', async ({ page, app }) => {
  await createProject(page, app, 'odd', 'Blank');
  const file = 'odd/main.tex';
  const source = '\\documentclass{article}\n\\usepackage{array}\n\\begin{document}\n\\begin{tabular}{w{c}{2cm}l}\n a & b \\\\\n\\end{tabular}\n\\end{document}\n';
  writeFileSync(join(app.workspace, file), source);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('tabular');
  await editVisually(page, 5);
  const dialog = page.getByRole('dialog', { name: 'Table builder' });
  await expect(dialog).toContainText('unsupported column specification');
  await dialog.getByRole('button', { name: 'Edit source' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.status-bar')).toContainText('Ln 4,');
  expect(app.read(file)).toBe(source);
});

test('takes a table from an HTML clipboard, CSV and XLSX', async ({ page, app }) => {
  const { file } = await openBlank(page, app, 'imports');
  await insert(page, /Insert table/);
  const dialog = page.getByRole('dialog', { name: 'Insert table' });
  await cell(dialog, 'A1').click();
  await cell(dialog, 'A1').evaluate((node) => {
    const data = new DataTransfer();
    data.setData('text/html', '<table><tr><th colspan="2">Sizes &amp; co</th></tr><tr><td><b>a_1</b></td><td>50%</td></tr></table>');
    data.setData('text/plain', 'ignored');
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(dialog.getByTestId('builder-source')).toContainText('Sizes \\& co');
  await expect(dialog.getByTestId('builder-source')).toContainText('a\\_1');
  await expect(dialog.getByTestId('builder-source')).toContainText('50\\%');

  await dialog.getByRole('button', { name: 'Import data…' }).click();
  const panel = dialog.getByRole('region', { name: 'Import data' });
  await panel.getByLabel('CSV, TSV or XLSX file').setInputFiles({ name: 'data.csv', mimeType: 'text/csv', buffer: Buffer.from('Name;Score\n"Smith; J.";10\nLee;9,5\n') });
  await expect(panel.getByRole('table', { name: 'Import preview' })).toContainText('Smith; J.');
  await panel.getByRole('button', { name: 'Replace table with data' }).click();
  await expect(dialog.getByTestId('builder-source')).toContainText('Smith; J. & 10');

  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const text = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
  const sheet = (body: string) => strToU8(`<worksheet ${main}>${body}</worksheet>`);
  const workbook = zipSync({
    'xl/workbook.xml': strToU8(`<workbook ${main} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="First" sheetId="1" r:id="a"/><sheet name="Second" sheetId="2" r:id="b"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': sheet(`<sheetData><row r="1">${text('A1', 'unused')}</row></sheetData>`),
    'xl/worksheets/sheet2.xml': sheet(`<sheetData><row r="1">${text('A1', 'Merged head')}</row><row r="2">${text('A2', 'x')}<c r="B2"><v>0.30000000000000004</v></c></row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells>`),
  });
  await dialog.getByRole('button', { name: 'Import data…' }).click();
  await panel.getByLabel('CSV, TSV or XLSX file').setInputFiles({ name: 'book.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(workbook) });
  await panel.getByLabel('Sheet').selectOption('1');
  await expect(panel).toContainText('1 merged ranges');
  await shot(page, 'import');
  await panel.getByRole('button', { name: 'Replace table with data' }).click();
  await expect(dialog.getByTestId('builder-source')).toContainText('\\multicolumn{2}{c}{Merged head}');
  await expect(dialog.getByTestId('builder-source')).toContainText('x & 0.3 ');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  expect(await saved(page, app, file)).toContain('Merged head');
  await compile(page);
});

test('creates and modifies equations without rewriting untouched ones', async ({ page, app }) => {
  // MathLive's fonts come with the app: nothing may be fetched elsewhere or go missing
  const bad: string[] = [];
  page.on('request', (r) => !r.url().startsWith(app.url) && !/^(data|blob):/.test(r.url()) && bad.push(r.url()));
  page.on('response', (r) => r.status() >= 400 && /font|woff|sound|mathlive|katex/i.test(r.url()) && bad.push(r.url()));
  const { file, original } = await openBlank(page, app, 'eq');
  await insert(page, /Insert equation/);
  const dialog = page.getByRole('dialog', { name: 'Insert equation' });
  await dialog.getByLabel('LaTeX', { exact: true }).fill('E = mc^2');
  await dialog.getByLabel('Label').fill('eq:energy');
  await expect(dialog.locator('math-field')).toBeVisible();
  await shot(page, 'equation');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const created = await saved(page, app, file);
  expect(created).toContain('\\begin{equation}\n  \\label{eq:energy}\n  E = mc^2\n\\end{equation}');
  await compile(page);

  await editVisually(page, lineOf(created, 'mc^2'));
  const edit = page.getByRole('dialog', { name: 'Edit equation' });
  await expect(edit.locator('math-field')).toBeVisible();
  await edit.getByRole('button', { name: 'Apply changes' }).click();
  await expect(edit).toBeHidden();
  expect(await saved(page, app, file)).toBe(created);

  // typing in the visual field writes back
  await editVisually(page, lineOf(created, 'mc^2'));
  await edit.locator('math-field').click();
  await expect(edit.locator('math-field')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('+x');
  await expect(edit.getByLabel('LaTeX', { exact: true })).toHaveValue(/\+x$/);
  await edit.getByRole('button', { name: 'Apply changes' }).click();
  const changed = await saved(page, app, file);
  expect(changed).not.toBe(created);
  expect(changed.replace(/\n {2}E.*\n/, '\n  E = mc^2\n')).toBe(created);
  await compile(page);

  // align: rows, a palette template and numbering
  await goToLine(page, lineOf(changed, 'Body text.'));
  await page.keyboard.press('Control+Alt+E');
  await dialog.getByLabel('Environment').selectOption('align');
  await dialog.getByLabel('Row 1 LaTeX').fill('a &= b + c');
  await dialog.getByRole('button', { name: 'Add row' }).click();
  await dialog.getByLabel('Row 2 LaTeX').fill('&= \\mathbb{R}');
  await dialog.getByLabel('Number row 2').uncheck();
  await shot(page, 'align');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const aligned = await saved(page, app, file);
  expect(aligned).toContain('a &= b + c \\\\\n  &= \\mathbb{R} \\nonumber');
  expect(aligned).toContain('\\usepackage{amssymb}');
  await compile(page);

  // a formula with a command MathLive does not know stays as written
  await goToLine(page, lineOf(aligned, 'Body text.'));
  await page.keyboard.press('Control+Alt+E');
  await dialog.getByLabel('LaTeX', { exact: true }).fill('\\myunknown{x} + 1');
  await expect(dialog).toContainText('cannot represent this formula');
  await expect(dialog.getByTestId('builder-source')).toContainText('\\myunknown{x} + 1');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  expect(await saved(page, app, file)).toBe(aligned);

  // the project library is an optional file
  await goToLine(page, lineOf(aligned, 'Body text.'));
  await page.keyboard.press('Control+Alt+E');
  await dialog.getByLabel('LaTeX', { exact: true }).fill('\\pi r^2');
  await dialog.getByRole('tab', { name: 'Project library' }).click();
  await dialog.getByLabel('Name for the current formula').fill('Area');
  await dialog.getByRole('button', { name: 'Save current formula' }).click();
  await expect(dialog.getByRole('button', { name: 'Area', exact: true })).toBeVisible();
  expect(JSON.parse(app.read('eq/.litcius/equations.json'))).toEqual({ version: 1, equations: [{ name: 'Area', latex: '\\pi r^2' }] });
  expect(original).not.toContain('equation');
  expect(bad).toEqual([]);
});

test('lays out subfigures, compiles them and undoes to the exact original', async ({ page, app }) => {
  const { file, original } = await openBlank(page, app, 'figs');
  await insert(page, /Insert figure/);
  const dialog = page.getByRole('dialog', { name: 'Insert figure' });
  await dialog.getByLabel('Add from computer (or drop files here)').setInputFiles([
    { name: 'Red plot.png', mimeType: 'image/png', buffer: png(200, 120, [200, 60, 60]) },
    { name: 'green.png', mimeType: 'image/png', buffer: png(200, 120, [60, 160, 60]) },
    { name: 'blue.png', mimeType: 'image/png', buffer: png(200, 120, [60, 60, 200]) },
    { name: 'blue.png', mimeType: 'image/png', buffer: png(200, 120, [60, 60, 120]) },
  ]);
  await expect(dialog.getByRole('list', { name: 'Images' }).getByRole('listitem')).toHaveCount(4);
  await expect(dialog.getByTestId('builder-source')).toContainText('figures/blue-2.png');
  await dialog.getByRole('button', { name: /\(a\)/ }).click();
  await dialog.getByLabel('Subcaption').fill('Red');
  await dialog.getByLabel('Sublabel').fill('fig:red');
  await dialog.getByRole('slider', { name: 'Crop left' }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect(dialog.getByTestId('builder-source')).toContainText('trim=50 0 0 0,clip');
  await dialog.getByLabel('Caption', { exact: true }).fill('Four colours');
  await dialog.getByLabel('Label', { exact: true }).fill('fig:colours');
  await shot(page, 'figure');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const created = await saved(page, app, file);
  expect(created).toContain('\\usepackage{subcaption}');
  expect(created).toContain('\\includegraphics[width=\\linewidth,trim=50 0 0 0,clip]{figures/Red-plot.png}');
  await compile(page);
  await expect(pdfText(page).first()).toContainText('Four colours');

  await editVisually(page, lineOf(created, 'fig:red'));
  const edit = page.getByRole('dialog', { name: 'Edit figure' });
  await edit.getByLabel('Caption', { exact: true }).fill('Four colors');
  await edit.getByRole('button', { name: 'Apply changes' }).click();
  expect(await saved(page, app, file)).toBe(created.replace('Four colours', 'Four colors'));

  await undo(page);
  expect(await saved(page, app, file)).toBe(created);
  await page.keyboard.press('Control+Z');
  expect(await saved(page, app, file)).toBe(original);
});

test('previews PDF images and explains why SVG cannot be included', async ({ page, app }) => {
  await openBlank(page, app, 'vector');
  await insert(page, /Insert figure/);
  const dialog = page.getByRole('dialog', { name: 'Insert figure' });
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
    + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
  const picker = dialog.getByLabel('Add from computer (or drop files here)');
  await picker.setInputFiles({ name: 'page.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  await expect(dialog.getByRole('img', { name: 'Selected figure' })).toBeVisible();
  await expect(dialog).toContainText('PDF, 200 × 100 bp');
  await picker.setInputFiles({ name: 'draw.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>') });
  await expect(dialog).toContainText('pdfLaTeX cannot include SVG files');
  await expect(dialog.getByRole('button', { name: 'Insert', exact: true })).toBeDisabled();
});

/** A real file drag, as from the desktop. */
async function dropFiles(page: Page, target: Locator, files: string[]): Promise<void> {
  const box = (await target.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, data: { items: [], files, dragOperationsMask: 1 } };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await session.send('Input.dispatchDragEvent', { type, ...at });
  await session.detach();
}

/** Drags with the mouse from the middle of `handle` to a point given as fractions of `frame`. */
async function dragTo(page: Page, handle: Locator, frame: Locator, x: number, y: number): Promise<void> {
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  const box = (await frame.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
  await page.mouse.up();
}

test('drops image files, crops by dragging and reorders tiles', async ({ page, app }, testInfo) => {
  await createProject(page, app, 'drops', 'Blank');
  const file = 'drops/main.tex';
  writeFileSync(join(app.workspace, file), '\\documentclass{article}\n\\usepackage{graphicx}\n\\graphicspath{{figures/}}\n\\begin{document}\nBody text.\n\n\\end{document}\n');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('graphicspath');
  const paths = (['first', 'second'] as const).map((name, i) => {
    const path = testInfo.outputPath(`${name}.png`);
    writeFileSync(path, png(200, 120, i ? [60, 160, 60] : [200, 60, 60]));
    return path;
  });
  await goToLine(page, 6);
  await page.keyboard.press('Control+Alt+F');
  const dialog = page.getByRole('dialog', { name: 'Insert figure' });
  await expect(dialog).toBeVisible();

  // a drop that misses the zone leaves the app where it is
  await dropFiles(page, dialog.getByLabel('Caption', { exact: true }), [paths[0]!]);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Images' })).toHaveCount(0);

  await dropFiles(page, dialog.getByRole('group', { name: 'Add images' }), paths);
  const tiles = dialog.getByRole('list', { name: 'Images' }).getByRole('listitem');
  await expect(tiles).toHaveCount(2);
  const source = dialog.getByTestId('builder-source');
  // \graphicspath makes the folder unnecessary, and the preview still finds the file
  await expect(source).toContainText('{first.png}');
  await expect(source).not.toContainText('figures/');
  const image = dialog.getByRole('img', { name: 'Selected figure' });
  await expect(image).toBeVisible();

  await tiles.nth(1).dragTo(tiles.nth(0));
  await expect(tiles.nth(0)).toContainText('second.png');
  await expect(source).toContainText(/second\.png[\s\S]*first\.png/);

  const frame = dialog.locator('.crop-frame');
  await dragTo(page, dialog.getByRole('slider', { name: 'Crop left' }), frame, 0.25, 0.5);
  await dragTo(page, dialog.getByRole('slider', { name: 'Crop top' }), frame, 0.6, 0.25);
  // 200 × 120 bp: a quarter off the left and the top, to within a pixel of the preview
  const trim = /trim=([\d.]+) 0 0 ([\d.]+),clip/.exec((await source.textContent())!)!;
  expect(Math.abs(Number(trim[1]) - 50)).toBeLessThan(2);
  expect(Math.abs(Number(trim[2]) - 30)).toBeLessThan(2);
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const created = await saved(page, app, file);
  expect(created).toContain('{second.png}');
  await compile(page);
});

test('reorders rows and columns by dragging and copies cells out as TSV', async ({ page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openBlank(page, app, 'drag');
  await insert(page, /Insert table/);
  const dialog = page.getByRole('dialog', { name: 'Insert table' });
  for (const [ref, text] of [['A1', 'a'], ['B1', 'b'], ['C1', 'c'], ['A2', 'd'], ['B2', '50\\%'], ['C2', '$x_1$']]) await setCell(dialog, ref!, text!);

  await dialog.getByRole('columnheader', { name: /^A/ }).dragTo(dialog.getByRole('columnheader', { name: /^C/ }));
  await expect(cell(dialog, 'A1')).toHaveAccessibleName('A1: b');
  await expect(cell(dialog, 'C1')).toHaveAccessibleName('C1: a');
  await dialog.getByRole('rowheader', { name: '2', exact: true }).dragTo(dialog.getByRole('rowheader', { name: '1', exact: true }));
  await expect(cell(dialog, 'A1')).toHaveAccessibleName('A1: 50\\%');
  await expect(cell(dialog, 'C2')).toHaveAccessibleName('C2: a');
  await expect(dialog.getByTestId('builder-source')).toContainText('50\\% & $x_1$ & d');

  await select(dialog, 'A1', 'C2');
  await page.keyboard.press('Control+C');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\r/g, '')).toBe('50%\t$x_1$\td\nb\tc\ta');
});
