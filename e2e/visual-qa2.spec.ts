/**
 * Visual mode: the title printed once, one line per equation row, molecules drawn inside
 * sentences, and numbers that follow added and removed equations as TeX prints them.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { compile, createProject, expect, type Server, test } from './fixtures';

const FILE = 'doc/main.tex';
const visual = (page: Page) => page.getByTestId('visual-editor');

async function mode(page: Page, name: 'Source' | 'Visual'): Promise<void> {
  await page.getByRole('radio', { name, exact: true }).click();
  if (name === 'Visual') await expect(visual(page)).toBeVisible();
  else await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
}

async function open(page: Page, app: Server, source: string): Promise<void> {
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, FILE), source);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('documentclass');
  await mode(page, 'Visual');
}

async function saved(page: Page, app: Server): Promise<string> {
  await page.waitForTimeout(150);
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved');
  return app.read(FILE);
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.LITCIUS_SHOTS;
  if (!dir) return;
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.screenshot({ path: join(dir, `${name}-${theme}.png`) });
  }
}

const TITLE = '\\documentclass{article}\n\\title{On Rings}\n\\author{A. Writer}\n\\begin{document}\n';

for (const [name, body] of [
  ['on its own', '\\maketitle\n\nText after it.\n'],
  ['in one paragraph with the text', '\\maketitle\nText after it.\n\n\\newpage Next page.\n'],
] as const) {
  test(`shows \\maketitle once when it stands ${name}`, async ({ page, app }) => {
    const source = `${TITLE}${body}\\end{document}\n`;
    await open(page, app, source);
    await expect(visual(page).locator('.preamble-card')).toContainText('On Rings');
    const text = visual(page).getByRole('textbox', { name: 'Paragraph' }).filter({ hasText: 'Text after it.' });
    await expect(text).toHaveText('Text after it.');
    const card = visual(page).locator('.command-covered');
    await expect(card).toHaveCount(1);
    expect((await card.boundingBox())!.height).toBeLessThanOrEqual(1);
    await expect(visual(page).locator('.chip-raw')).toHaveCount(0);
    await shot(page, 'title');

    // Backspace joins nothing into the command; it selects the block, which then says what it is
    await text.click({ position: { x: 2, y: 4 } });
    await page.keyboard.press('Home');
    await page.keyboard.press('Backspace');
    await expect(visual(page).locator('.block.is-selected .command-card')).toHaveText('Title block');
    expect((await card.boundingBox())!.height).toBeGreaterThan(10);
    expect(await saved(page, app)).toBe(source);
  });
}

test('labels the command where no title card shows it', async ({ page, app }) => {
  await open(page, app, '\\documentclass{article}\n\\begin{document}\n\\maketitle\nText.\n\\end{document}\n');
  await expect(visual(page).locator('.command-card')).toHaveText('Title block');
  await expect(visual(page).locator('.command-covered')).toHaveCount(0);
});

test('keeps each row of an alignment on one line, on screen and as text', async ({ page, app }) => {
  const long = Array.from({ length: 40 }, (_, i) => `x_{${i}}`).join('+');
  await open(page, app, `\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\begin{align}\n  a &= b + c \\\\\n  \\intertext{and}\n  d &= e + f\n\\end{align}\n\n\\begin{align*}\n  y &= ${long}\n\\end{align*}\n\\end{document}\n`);
  const rows = visual(page).locator('.equation-row');
  await expect(rows).toHaveCount(3);
  await expect(visual(page).getByRole('math', { name: 'a = b + c (1)', exact: true })).toBeVisible();
  await expect(visual(page).getByRole('math', { name: 'd = e + f (2)', exact: true })).toBeVisible();
  for (let i = 0; i < 3; i++) {
    const tops = await rows.nth(i).locator('td').evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().top));
    expect(new Set(tops.map(Math.round)).size).toBe(1);
  }
  const lines = await visual(page).locator('.equation-rows').first().evaluate((t) => (t as HTMLElement).innerText.replace(/\u200b/g, '').split('\n').filter((l) => l.trim()));
  expect(lines.map((l) => l.replace(/\s+/g, ''))).toEqual(['a=b+c(1)', 'and', 'd=e+f(2)']);
  // too wide: scrolls, does not wrap
  const wide = visual(page).locator('.equation-scroll').last();
  expect(await wide.evaluate((n) => n.scrollWidth > n.clientWidth)).toBe(true);
  expect((await rows.nth(2).boundingBox())!.height).toBeLessThan(60);
  await shot(page, 'align');
});

const installed = (file: string) => {
  try {
    execFileSync('kpsewhich', [file], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

test('draws a molecule inside a sentence on its line, and again after its source changes', async ({ page, app }) => {
  test.skip(!['chemfig.sty', 'simplekv.tex'].every(installed), 'needs chemfig');
  const source = '\\documentclass{article}\n\\usepackage{chemfig}\n\\begin{document}\nThe ring \\chemfig{*6(=-=-=-)} and the acid \\chemfig{CH_3-C(=[2]O)-OH} in a sentence.\n\\end{document}\n';
  await open(page, app, source);
  const pictures = visual(page).locator('.chip-picture img');
  await expect(pictures).toHaveCount(2, { timeout: 90_000 });
  // the letters stand on the line of the text, the bond above them reaches up
  const depth = await pictures.nth(1).evaluate((n) => parseFloat((n as HTMLElement).style.verticalAlign));
  const height = (await pictures.nth(1).boundingBox())!.height;
  expect(depth).toBeLessThan(0);
  expect(-depth).toBeLessThan(height / 2);
  expect(app.read(FILE)).toBe(source);
  await shot(page, 'inline');

  const before = await pictures.first().getAttribute('src');
  await visual(page).locator('.block').filter({ hasText: 'in a sentence' }).click({ position: { x: 4, y: 4 } });
  await page.getByRole('button', { name: 'Edit source' }).first().click();
  const box = visual(page).getByRole('textbox', { name: 'Block source' });
  await box.fill((await box.inputValue()).replace('*6(=-=-=-)', '*5(-----)'));
  await box.press('Escape');
  await expect(box).toBeHidden();
  await expect(pictures).toHaveCount(2, { timeout: 90_000 });
  await expect.poll(() => pictures.first().getAttribute('src'), { timeout: 90_000 }).not.toBe(before);
});

test('renumbers equations and \\eqref as they are added and removed, like the build', async ({ page, app }) => {
  const source = '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nFirst.\n\n\\begin{equation}\\label{eq:b}\n  b = 2\n\\end{equation}\n\nSee \\eqref{eq:b}.\n\\end{document}\n';
  await open(page, app, source);
  const numbers = visual(page).locator('.equation-number');
  const ref = visual(page).locator('.chip-ref');
  const built = async () => {
    await mode(page, 'Source');
    await compile(page);
    await mode(page, 'Visual');
    return /\\newlabel\{eq:b\}\{\{([^{}]*)\}/.exec(app.read('doc/.litcius/build/main.aux'))?.[1];
  };
  await expect(numbers).toHaveText(['(1)']);
  await expect(ref).toHaveText('(1)');

  await visual(page).locator('.block').filter({ hasText: 'First.' }).getByRole('button', { name: 'Insert block below' }).press('Enter');
  await page.getByRole('menuitem', { name: 'Equation' }).click();
  const dialog = page.getByRole('dialog', { name: /equation/i });
  await dialog.getByRole('textbox', { name: 'LaTeX' }).fill('a = 1');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(numbers).toHaveText(['(1)', '(2)']);
  await expect(ref).toHaveText('(2)');
  await saved(page, app);
  expect(await built()).toBe('2');
  await expect(ref).toHaveText('(2)');

  const added = visual(page).locator('.block-equation').first();
  await added.focus();
  await page.keyboard.press('Delete');
  await expect(numbers).toHaveText(['(1)']);
  await expect(ref).toHaveText('(1)');
  await saved(page, app);
  expect(await built()).toBe('1');
  await expect(ref).toHaveText('(1)');
});
