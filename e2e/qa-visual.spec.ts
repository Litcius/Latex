/** QA mode: what Visual mode says it has drawn, or left as source. */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { createProject, expect, type Server, test } from './fixtures';

interface Item { kind: string; line: number; source: string; state: string; reason: string | null; message?: string }

const FILE = 'doc/main.tex';
const DOCUMENT = `\\documentclass{article}
\\usepackage{amsmath,tikz}
\\begin{document}

Words.

\\begin{equation}
  a = b
\\end{equation}

\\begin{tikzpicture}
  \\draw (0,0) -- (1,1);
\\end{tikzpicture}

\\begin{tikzpicture}
  \\draw (0,0) -- ;
\\end{tikzpicture}

\\begin{tabular}{l}
  x
\\end{tabular}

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

const items = (page: Page) => page.evaluate(() => (window as unknown as { __litciusQa?: { visual: { items: Item[] } | null } }).__litciusQa?.visual?.items ?? []);
const brief = async (page: Page) => (await items(page)).map((i) => `${i.line} ${i.kind} ${i.state}${i.reason ? ` ${i.reason}` : ''}`);

async function setting(page: Page, name: string, on: boolean): Promise<void> {
  await page.getByRole('button', { name: /^Settings/ }).click();
  await page.getByRole('checkbox', { name, exact: true }).setChecked(on);
  await page.keyboard.press('Escape');
}

async function open(page: Page, app: Server): Promise<void> {
  await createProject(page, app, 'doc', 'Blank');
  await setting(page, 'QA mode', true);
  writeFileSync(join(app.workspace, FILE), DOCUMENT);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('documentclass');
  await page.getByRole('radio', { name: 'Visual' }).click();
}

test.use({ viewport: { width: 1440, height: 1500 } });
test.skip(!installed('tikz.sty'), 'needs TikZ');

test('reports drawn, broken and switched-off pictures with their lines', async ({ page, app }) => {
  await open(page, app);
  await expect.poll(() => brief(page), { timeout: 90_000 }).toEqual([
    '7 equation rendered', '11 picture rendered', '15 picture source failed', '19 table rendered',
  ]);
  const broken = (await items(page))[2]!;
  expect(broken.message).toBeTruthy();
  expect(broken.source).toContain('\\begin{tikzpicture}');

  // lines follow text added above
  await page.getByRole('textbox', { name: 'Paragraph' }).filter({ hasText: 'Words.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('More.');
  await expect.poll(() => brief(page), { timeout: 90_000 }).toEqual([
    '9 equation rendered', '13 picture rendered', '17 picture source failed', '21 table rendered',
  ]);

  await setting(page, 'Preview pictures in Visual mode', false);
  await expect.poll(() => brief(page)).toEqual([
    '9 equation rendered', '13 picture source disabled', '17 picture source disabled', '21 table rendered',
  ]);

  await page.getByRole('radio', { name: 'Source' }).click();
  await expect.poll(() => items(page)).toEqual([]);
});

test('reports a molecule inside a sentence that could not be drawn, and why', async ({ page, app }) => {
  test.skip(!['chemfig.sty', 'simplekv.tex'].every(installed), 'needs chemfig');
  await open(page, app);
  writeFileSync(join(app.workspace, FILE), '\\documentclass{article}\n\\usepackage{chemfig}\n\\begin{document}\nA \\chemfig{A-B} and \\chemfig{\\nothing} here.\n\\end{document}\n');
  await expect.poll(() => brief(page), { timeout: 90_000 }).toEqual(['4 inlinePicture rendered', '4 inlinePicture source failed']);
  expect((await items(page))[1]!.message).toBeTruthy();
});
