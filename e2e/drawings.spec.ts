import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, createProject, expect, goToLine, test } from './fixtures';
import type { Page } from '@playwright/test';

const insert = async (page: Page, what: RegExp) => {
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: what }).click();
};
const shot = async (page: Page, name: string) => {
  const dir = process.env.SCREENSHOTS;
  if (!dir) return;
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(dir, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
};
const lineOf = (text: string, part: string) => text.split('\n').findIndex((l) => l.includes(part)) + 1;

test('plots project data with PGFPlots, reopens the plot and notices hand edits', async ({ page, app }) => {
  await createProject(page, app, 'plots', 'Article');
  mkdirSync(join(app.workspace, 'plots/data'));
  writeFileSync(join(app.workspace, 'plots/data/run.csv'), 'time,speed,err\n1,2.5,0.4\n2,4.1,0.5\n3,8.9,0.7\n4,15.8,1\n');
  writeFileSync(join(app.workspace, 'plots/data/kinds.tsv'), 'material\tmass_kg\nsteel\t7.8\nfoam\t0.4\nwood\t0.9\n');
  await goToLine(page, lineOf(app.read('plots/main.tex'), '\\end{document}') - 1);

  await insert(page, /Insert plot/);
  const dialog = page.getByRole('dialog', { name: 'Plot builder' });
  await dialog.getByLabel('Data file').selectOption('data/run.csv');
  await dialog.getByRole('group', { name: 'Series 1' }).getByLabel('Error bars').selectOption('err');
  await dialog.getByLabel('X unit').fill('s');
  await dialog.getByLabel('Y label').fill('Speed $v$');
  await dialog.getByRole('button', { name: 'Add annotation' }).click();
  await dialog.getByRole('group', { name: 'Annotation 1' }).getByLabel('Text').fill('onset');
  await dialog.getByRole('group', { name: 'Annotation 1' }).getByLabel('At x').fill('2');
  await dialog.getByRole('group', { name: 'Annotation 1' }).getByLabel('At y').fill('10');
  await dialog.getByLabel('Caption').fill('Measured speed');
  await expect(dialog.getByRole('img', { name: /line plot of speed/ })).toBeVisible();
  await shot(page, 'plot-builder');
  await dialog.getByRole('button', { name: 'Export PNG' }).click();
  await expect.poll(() => existsSync(join(app.workspace, 'plots/exports/run.png'))).toBe(true);
  await dialog.getByRole('button', { name: 'Export SVG' }).click();
  await expect.poll(() => existsSync(join(app.workspace, 'plots/exports/run.svg'))).toBe(true);
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(dialog).toBeHidden();

  await insert(page, /Insert plot/);
  await dialog.getByLabel('Plot type').selectOption('bar');
  await dialog.getByLabel('Data file').selectOption('data/kinds.tsv');
  await expect(dialog.getByRole('img', { name: /bar plot/ })).toContainText('steel');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await insert(page, /Insert plot/);
  await dialog.getByLabel('Plot type').selectOption('histogram');
  await dialog.getByLabel('Data file').selectOption('data/run.csv');
  await dialog.getByRole('group', { name: 'Series 1' }).getByLabel('Values').selectOption('speed');
  await dialog.getByLabel('Bins').fill('3');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.keyboard.press('Control+S');
  await expect.poll(() => app.read('plots/main.tex')).toContain('\\closedcycle');
  const written = app.read('plots/main.tex');
  expect(written).toContain('{data/run.csv};');
  expect(written).toContain('xticklabels from table={data/kinds.tsv}{material}');
  expect(written).toContain('\\usepackage{pgfplots}');
  await compile(page);
  await expect(page.locator('.pdf-view')).toContainText('Measured speed');
  await expect(page.locator('.pdf-view')).toContainText('onset');
  await expect(page.locator('.pdf-view')).toContainText('foam');
  await shot(page, 'plot-compiled');

  // reopen, change, and the drawing is rewritten in place
  await goToLine(page, lineOf(written, 'xlabel={time (s)}'));
  await page.keyboard.press('Control+Alt+V');
  await expect(dialog.getByLabel('X unit')).toHaveValue('s');
  await dialog.getByLabel('X unit').fill('ms');
  await dialog.getByRole('button', { name: 'Apply changes' }).click();
  await page.keyboard.press('Control+S');
  await expect.poll(() => app.read('plots/main.tex')).toContain('xlabel={time (ms)}');

  // a hand edit is reported and kept unless replacing is asked for
  writeFileSync(join(app.workspace, 'plots/main.tex'), app.read('plots/main.tex').replace(/grid=major(?![\s\S]*grid=major)/, 'grid=both'));
  await expect(page.locator('.view-lines').first()).toContainText('grid=both');
  await goToLine(page, lineOf(app.read('plots/main.tex'), 'grid=both'));
  await page.keyboard.press('Control+Alt+V');
  await expect(dialog.getByRole('alert')).toContainText('edited by hand');
  await expect(dialog.getByRole('button', { name: 'Apply changes' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Edit source' }).click();
  await expect(dialog).toBeHidden();
  expect(app.read('plots/main.tex')).toContain('grid=both');
});

test('draws a flowchart and axes as TikZ, compiles and reopens them', async ({ page, app }) => {
  await createProject(page, app, 'draw', 'Article');
  await goToLine(page, lineOf(app.read('draw/main.tex'), '\\end{document}') - 1);
  await insert(page, /Insert diagram/);
  const dialog = page.getByRole('dialog', { name: 'Diagram builder' });
  const text = dialog.getByLabel('Text (LaTeX, math in $…$)');
  await dialog.getByRole('button', { name: 'Start / end' }).click();
  await text.fill('Begin');
  await dialog.getByRole('button', { name: 'Input / output' }).click();
  await text.fill('Read $x_0$');
  await dialog.getByRole('button', { name: 'Decision' }).click();
  await text.fill('$x > \\alpha$?');
  const node = (id: string) => dialog.getByRole('button', { name: new RegExp(` ${id}: `) });
  // select and connect by keyboard
  for (const [from, to] of [['n1', 'n2'], ['n2', 'n3']] as const) {
    await node(from).focus();
    await page.keyboard.press('Enter');
    await node(to).focus();
    await page.keyboard.press('Shift+Enter');
    await dialog.getByRole('button', { name: 'Connect the two selected' }).click();
  }
  await dialog.getByRole('group', { name: 'Selected connector' }).getByLabel('Label', { exact: true }).fill('yes');
  await node('n3').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+z');
  await dialog.getByRole('button', { name: 'Axes' }).click();
  // drag a shape with the pointer
  const box = (await node('n3').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await dialog.getByLabel('Caption').fill('Control flow');
  await shot(page, 'diagram-builder');
  await dialog.getByRole('button', { name: 'Export SVG' }).click();
  await expect.poll(() => existsSync(join(app.workspace, 'draw/exports/diagram.svg'))).toBe(true);
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.keyboard.press('Control+S');
  await expect.poll(() => app.read('draw/main.tex')).toContain('\\usetikzlibrary{shapes.geometric}');
  await compile(page);
  await expect(page.locator('.pdf-view')).toContainText('Control flow');
  await expect(page.locator('.pdf-view')).toContainText('Begin');
  await shot(page, 'diagram-compiled');

  const written = app.read('draw/main.tex');
  await goToLine(page, lineOf(written, 'Begin'));
  await page.keyboard.press('Control+Alt+V');
  await expect(node('n2')).toBeVisible();
  await node('n1').focus();
  await page.keyboard.press('Enter');
  await text.fill('Start');
  await dialog.getByRole('button', { name: 'Apply changes' }).click();
  await page.keyboard.press('Control+S');
  await expect.poll(() => app.read('draw/main.tex')).toBe(written.replace('{Begin}', '{Start}'));

  // code outside the subset opens with the reason, and is left alone
  writeFileSync(join(app.workspace, 'draw/main.tex'), app.read('draw/main.tex').replace('\\end{tikzpicture}', '  \\fill (0,0) circle (2pt);\n  \\end{tikzpicture}'));
  await expect(page.locator('.view-lines').first()).toContainText('circle (2pt)');
  await goToLine(page, lineOf(app.read('draw/main.tex'), '{Start}'));
  await page.keyboard.press('Control+Alt+V');
  await expect(dialog).toContainText('it uses \\fill');
  await expect(dialog.getByRole('button', { name: 'Edit source' })).toBeVisible();
});

test('exports a plot and a diagram as PDF by compiling them on their own', async ({ page, app }) => {
  await createProject(page, app, 'pdfs');
  mkdirSync(join(app.workspace, 'pdfs/data'), { recursive: true });
  writeFileSync(join(app.workspace, 'pdfs/data/run.csv'), 'x,y\n1,2\n2,4\n3,9\n');
  await goToLine(page, 12);
  const command = async (title: string) => {
    await page.keyboard.press('Control+Shift+P');
    await page.getByRole('combobox', { name: 'Type a command' }).fill(title);
    await page.keyboard.press('Enter');
  };
  await command('Insert plot');
  const plot = page.getByRole('dialog', { name: 'Plot builder' });
  await plot.getByLabel('Data file').selectOption('data/run.csv');
  await plot.getByRole('button', { name: 'Export PDF file' }).click();
  await expect.poll(() => existsSync(join(app.workspace, 'pdfs/exports/run.pdf')), { timeout: 90_000 }).toBe(true);
  await plot.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();

  await command('Insert diagram');
  const diagram = page.getByRole('dialog', { name: 'Diagram builder' });
  await diagram.getByRole('button', { name: 'Process' }).click();
  await diagram.getByRole('button', { name: 'Export PDF file' }).click();
  await expect.poll(() => existsSync(join(app.workspace, 'pdfs/exports/diagram.pdf')), { timeout: 90_000 }).toBe(true);
});
