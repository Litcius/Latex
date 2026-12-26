/** Pictures written in LaTeX, drawn in Visual mode by the installed TeX. The source is only read. */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { createProject, expect, type Server, test } from './fixtures';

const FILE = 'doc/main.tex';
const CHART = '\\begin{tikzpicture}\\begin{axis}[ybar, ymin=0, ymax=100]\n  \\addplot coordinates {(1,45) (2,62) (3,78) (4,92)};\n\\end{axis}\\end{tikzpicture}';
const DOCUMENT = `\\documentclass{article}
\\usepackage{pgfplots,chemfig}
\\pgfplotsset{compat=1.16}
\\begin{document}

Opening words.

\\begin{figure}
  \\centering
  ${CHART}
  \\caption{Scores by week}
\\end{figure}

\\begin{center}
  \\chemfig{*6(=-=-=-)} \\qquad \\chemfig{CH_3-C(=[2]O)-OH}
\\end{center}

\\begin{tikzpicture}
  \\draw[->] (0,0) -- node[above] {flow} (3,0) node[right, draw, circle] {B};
\\end{tikzpicture}

\\end{document}
`;

const installed = (file: string) => {
  try {
    execFileSync('kpsewhich', [file], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const editor = (page: Page) => page.getByTestId('visual-editor');
const pictures = (page: Page) => editor(page).locator('img.tex-preview-page');

async function open(page: Page, app: Server): Promise<void> {
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, FILE), DOCUMENT);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('documentclass');
  await page.getByRole('radio', { name: 'Visual' }).click();
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.LITCIUS_SHOTS;
  if (!dir) return;
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await editor(page).screenshot({ path: join(dir, `${name}-${theme}.png`) });
  }
}

test.use({ viewport: { width: 1440, height: 1500 } });
test.skip(!['pgfplots.sty', 'chemfig.sty', 'simplekv.tex'].every(installed), 'needs pgfplots and chemfig');

test('charts, molecules and diagrams are drawn, follow changes and leave the source alone', async ({ page, app }) => {
  await open(page, app);
  await expect(pictures(page)).toHaveCount(3, { timeout: 90_000 });
  await expect(editor(page).getByRole('textbox', { name: 'Figure caption' })).toHaveText('Scores by week');
  await expect(editor(page).getByRole('img', { name: 'Preview of a figure' })).toBeVisible();
  // folded until asked for
  await expect(editor(page).locator('.tex-preview pre').first()).toBeHidden();
  expect(app.read(FILE)).toBe(DOCUMENT);
  await shot(page, 'previews');

  const chart = pictures(page).first();
  const before = await chart.getAttribute('src');
  await editor(page).locator('.block').filter({ has: page.getByRole('img', { name: 'Preview of a figure' }) }).hover();
  await editor(page).getByRole('button', { name: 'Edit source' }).first().click();
  const source = editor(page).getByRole('textbox', { name: 'Block source' });
  await source.fill((await source.inputValue()).replace('(4,92)', '(4,20)'));
  await expect(chart).not.toHaveAttribute('src', before!, { timeout: 60_000 });
  await source.fill((await source.inputValue()).replace('(4,20)', '(4,20'));
  await expect(editor(page).getByRole('alert')).toContainText('Preview failed', { timeout: 60_000 });
  await shot(page, 'failed');
  await source.fill((await source.inputValue()).replace('(4,20', '(4,20)'));
  await expect(pictures(page)).toHaveCount(3, { timeout: 60_000 });
  await editor(page).getByRole('button', { name: 'Done' }).click();

  // typing elsewhere keeps the commands of the drawn blocks
  const text = editor(page).getByRole('textbox', { name: 'Paragraph' }).filter({ hasText: 'Opening' });
  await text.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' More.');
  await expect.poll(() => app.read(FILE)).toBe(DOCUMENT.replace('Opening words.', 'Opening words. More.').replace('(4,92)', '(4,20)'));

  await page.evaluate(() => localStorage.setItem('litcius.settings', JSON.stringify({ language: 'ko' })));
  await page.reload();
  await page.getByRole('button', { name: /doc/ }).first().click();
  await page.getByRole('radio', { name: '비주얼' }).click();
  await expect(pictures(page)).toHaveCount(3, { timeout: 90_000 });
  await shot(page, 'previews-ko');
});
