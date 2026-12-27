/** Home and back: nothing may be read from a closed document, and nothing typed may be lost. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { compile, createProject, expect, type Server, test } from './fixtures';

const DOC = String.raw`\documentclass{article}
\usepackage{amsmath}
\title{Home sample}
\author{Tester}
\begin{document}
\maketitle

First paragraph with \eqref{eq:a}.

\section{Math}
\begin{equation}\label{eq:a} E = mc^2 \end{equation}

\newpage
Second page text.

\end{document}
`;

const HOME = 'Close project and return to the start screen';

async function open(page: Page, app: Server, mode: 'Source' | 'Visual'): Promise<string[]> {
  const errors: string[] = [];
  // Monaco rejects its own pending work with "Canceled" when an editor is disposed; that is no failure.
  page.on('pageerror', (e) => e.name !== 'Canceled' && errors.push(e.stack ?? String(e)));
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, 'doc/main.tex'), DOC);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('Home sample');
  await page.getByRole('radio', { name: mode, exact: true }).click();
  await page.getByRole('radio', { name: 'Split', exact: true }).click();
  await compile(page);
  await expect(page.locator('.pdf-page')).toHaveCount(2);
  return errors;
}

async function home(page: Page): Promise<void> {
  await page.getByRole('button', { name: HOME }).click();
  await expect(page.getByRole('button', { name: /New project/ })).toBeVisible();
}

async function reopen(page: Page, mode: 'Source' | 'Visual'): Promise<void> {
  await page.getByRole('button', { name: /^doc/ }).first().click();
  await expect(mode === 'Visual' ? page.getByTestId('visual-editor') : page.locator('.monaco-editor .view-lines').first())
    .toContainText('Second page text');
  await expect(page.locator('.pdf-page')).toHaveCount(2);
}

for (const mode of ['Visual', 'Source'] as const) {
  test(`goes home and back from ${mode} mode`, async ({ page, app }) => {
    const errors = await open(page, app, mode);
    for (let i = 0; i < 5; i++) {
      await home(page);
      await reopen(page, mode);
    }
    // and while a compile is running
    await page.getByRole('button', { name: 'Compile', exact: true }).first().click();
    await home(page);
    await reopen(page, mode);
    expect(errors).toEqual([]);
    expect(app.read('doc/main.tex')).toBe(DOC);
  });
}

test('keeps an edit made just before going home', async ({ page, app }) => {
  const errors = await open(page, app, 'Visual');
  const paragraph = page.getByTestId('visual-editor').getByRole('textbox', { name: 'Paragraph' }).filter({ hasText: 'Second page' });
  await paragraph.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Added.');
  await home(page);
  await reopen(page, 'Visual');
  expect(app.read('doc/main.tex')).toBe(DOC.replace('Second page text.', 'Second page text. Added.'));
  expect(errors).toEqual([]);
});
