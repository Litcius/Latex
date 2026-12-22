/** Visual mode: a block editor over the same buffer, checked through the file on disk and pdflatex. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { compile, createProject, expect, pdfText, type Server, test } from './fixtures';

const FILE = 'doc/main.tex';

const DOCUMENT = String.raw`\documentclass{article}
\usepackage{amsmath}
\newcommand{\myterm}[1]{\textit{#1}}
\title{Visual test}
\author{A. Writer}
\begin{document}
\maketitle

\section{Introduction}\label{sec:intro}

The quick % a comment stays
brown fox jumps over $x^2$ and \myterm{the lazy dog}, see
Section~\ref{sec:intro}.

\begin{itemize}
  \item First item
  \item Second item
\end{itemize}

\begin{tikzfake}
  \draw (0,0) -- (1,1);
\end{tikzfake}

\section{Results}

Results text.

\end{document}
`.replace('\\begin{tikzfake}\n  \\draw (0,0) -- (1,1);\n\\end{tikzfake}', '\\newenvironment{odd}{}{}\n\\begin{odd}\n  \\hfill\\rule{1cm}{1pt}  % keep me\n\\end{odd}\n\n\\begin{picture}(10,10)\n  \\put(0,0){keep me too}\n\\end{picture}');

async function open(page: Page, app: Server, source = DOCUMENT): Promise<void> {
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, FILE), source);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText(source.split('\n')[0]!.slice(0, 20));
  await page.getByRole('radio', { name: 'Visual' }).click();
  await expect(page.getByTestId('visual-editor')).toBeVisible();
}

const saved = async (page: Page, app: Server) => {
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved');
  return app.read(FILE);
};
const paragraph = (page: Page, has: string) => page.getByTestId('visual-editor').getByRole('textbox', { name: 'Paragraph' }).filter({ hasText: has });
const block = (page: Page, has: string) => page.getByTestId('visual-editor').locator('.block').filter({ hasText: has }).first();

/** Puts the caret right after `after` inside a text editor. */
async function caretAfter(page: Page, box: ReturnType<typeof paragraph>, after: string): Promise<void> {
  await box.click();
  await box.evaluate((node, text) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.textContent!.indexOf(text);
      if (at >= 0) {
        getSelection()!.collapse(n, at + text.length);
        return;
      }
    }
    throw new Error(`no ${text}`);
  }, after);
  // ProseMirror reads the DOM selection on the next event loop turn
  await page.waitForTimeout(50);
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

test('edits text around unsupported commands without touching them', async ({ page, app }) => {
  await open(page, app);
  const text = paragraph(page, 'quick');
  await expect(text.locator('.chip')).toHaveCount(3);
  await shot(page, 'visual');
  await caretAfter(page, text, 'brown');
  await page.keyboard.type(' red');
  await caretAfter(page, text, 'quick');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('et');
  let expected = DOCUMENT.replace('brown fox', 'brown red fox').replace('quick', 'quiet');
  expect(await saved(page, app)).toBe(expected);

  // a heading and a list item
  await caretAfter(page, page.getByRole('textbox', { name: 'Heading' }).filter({ hasText: 'Results' }), 'Results');
  await page.keyboard.type(' and data');
  await caretAfter(page, page.getByRole('textbox', { name: 'List item' }).filter({ hasText: 'First' }), 'First item');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Between');
  await page.keyboard.press('Tab');
  expected = expected.replace('\\section{Results}', '\\section{Results and data}')
    .replace('  \\item First item\n', '  \\item First item\n    \\begin{itemize}\n      \\item Between\n    \\end{itemize}\n');
  expect(await saved(page, app)).toBe(expected);
  await page.getByRole('radio', { name: 'Split' }).click();
  await compile(page);
  await expect(pdfText(page).first()).toContainText('lazy');
  await shot(page, 'visual-split');
});

test('reorders blocks and sections leaving their bytes alone', async ({ page, app }) => {
  await open(page, app);
  await block(page, 'Results text.').click({ position: { x: 4, y: 4 } });
  await paragraph(page, 'Results text.').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+ArrowUp');
  let now = await saved(page, app);
  expect(now.indexOf('Results text.')).toBeLessThan(now.indexOf('\\section{Results}'));
  await page.keyboard.press('Alt+ArrowDown');
  expect(await saved(page, app)).toBe(DOCUMENT);

  // the whole section, by its handle
  const results = block(page, 'Results');
  await results.hover();
  await results.getByRole('button', { name: 'Drag to move block' }).dragTo(block(page, 'Introduction'), { targetPosition: { x: 100, y: 3 } });
  now = await saved(page, app);
  expect(now.indexOf('\\section{Results}')).toBeLessThan(now.indexOf('\\section{Introduction}'));
  expect(now).toContain('\\section{Results}\n\nResults text.\n\n\\section{Introduction}');
  const lines = (s: string) => s.split('\n').filter(Boolean).sort();
  expect(lines(now)).toEqual(lines(DOCUMENT));
  await page.getByRole('radio', { name: 'Split' }).click();
  await compile(page);
});

test('inserts, converts, duplicates and deletes blocks, and undoes across modes', async ({ page, app }) => {
  await open(page, app);
  const results = block(page, 'Results text.');
  await results.hover();
  await results.getByRole('button', { name: 'Insert block below' }).click();
  await page.getByRole('menuitem', { name: 'Paragraph' }).click();
  await expect(page.locator('.visual .inline[data-placeholder] .ProseMirror')).toBeFocused();
  await page.keyboard.type('A new paragraph.');
  let now = await saved(page, app);
  expect(now).toBe(DOCUMENT.replace('Results text.\n\n', 'Results text.\n\nA new paragraph.\n\n'));

  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.getByRole('menuitem', { name: 'Bulleted list' }).click();
  await expect(page.getByRole('textbox', { name: 'List item' }).last()).toBeFocused();
  await page.keyboard.type('listed');
  now = await saved(page, app);
  expect(now).toContain('A new paragraph.\n\n\\begin{itemize}\n  \\item listed\n\\end{itemize}');

  const inspector = page.getByRole('complementary', { name: 'Block inspector' });
  await paragraph(page, 'A new paragraph.').click();
  await inspector.getByRole('button', { name: 'Turn into heading' }).click();
  await inspector.getByLabel('Label').fill('sec:new');
  await inspector.getByLabel('Label').press('Enter');
  expect(await saved(page, app)).toContain('\\section{A new paragraph.}\\label{sec:new}');
  await inspector.getByRole('button', { name: 'Duplicate' }).click();
  expect((await saved(page, app)).match(/A new paragraph/g)).toHaveLength(2);
  await inspector.getByRole('button', { name: 'Delete' }).click();
  expect((await saved(page, app)).match(/A new paragraph/g)).toHaveLength(1);

  // one history: undo in source mode takes back what was done visually
  await page.getByRole('radio', { name: 'Source' }).click();
  await page.locator('.monaco-editor .view-lines').first().click();
  for (let i = 0; i < 40 && app.read(FILE) !== DOCUMENT; i++) {
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(100);
    await saved(page, app);
  }
  expect(app.read(FILE)).toBe(DOCUMENT);
  // and redo in visual mode brings it forward again
  await page.getByRole('radio', { name: 'Visual' }).click();
  await paragraph(page, 'Results text.').click();
  await page.keyboard.press('Control+Y');
  await expect.poll(() => app.read(FILE)).not.toBe(DOCUMENT);
});

test('composes Korean with an input method without writing half syllables', async ({ page, app }) => {
  await open(page, app);
  const text = paragraph(page, 'Results text.');
  await caretAfter(page, text, 'Results text.');
  const session = await page.context().newCDPSession(page);
  const compose = async (steps: string[]) => {
    for (const s of steps) await session.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length });
  };
  await page.keyboard.type(' ');
  await saved(page, app);
  await compose(['\u3131', '\uAC00', '\uAC04']);
  // past the quiet period that follows our own writes
  await page.waitForTimeout(6000);
  // nothing reaches the file while composing
  expect(app.read(FILE)).not.toMatch(/[\u3131-\uD7A3]/);
  await expect(text).toContainText('\uAC04');
  await session.send('Input.insertText', { text: '\uD55C' });
  await compose(['\u3131', '\uAE00']);
  await session.send('Input.insertText', { text: '\uAE00' });
  await page.keyboard.type('.');
  await expect(text).toContainText('\uD55C\uAE00.');
  expect(await saved(page, app)).toBe(DOCUMENT.replace('Results text.', 'Results text. \uD55C\uAE00.'));
});

test('loses no keystrokes on a slow machine and stays responsive in a 1 MB document', async ({ page, app }) => {
  const filler = Array.from({ length: 4400 }, (_, i) => `Paragraph number ${i} has some words, $a_{${i}}$, and \\textbf{bold} text in it that goes on for a while to fill the line.\n% note ${i}\n\nMore of paragraph ${i} follows here with a citation~\\cite{k${i}} and others.`).join('\n\n');
  const source = `\\documentclass{article}\n\\begin{document}\n\\section{Big}\n\n${filler}\n\n\\end{document}\n`;
  expect(source.length).toBeGreaterThan(900_000);
  await open(page, app, source);
  await expect(paragraph(page, 'number 0 has')).toBeVisible();
  expect(await page.locator('.visual .block').count()).toBeLessThan(120);
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await caretAfter(page, paragraph(page, 'number 1 has'), 'words,');
  const typed = ' every single keystroke of this sentence arrives in order 0123456789';
  const start = Date.now();
  await page.keyboard.type(typed, { delay: 15 });
  await expect(paragraph(page, 'number 1 has')).toContainText(typed.trim());
  console.log(`typed ${typed.length} characters in ${Date.now() - start} ms at 4x throttling`);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  expect(await saved(page, app)).toBe(source.replace('Paragraph number 1 has some words,', `Paragraph number 1 has some words,${typed}`));
});

test('shows a conflict while in visual mode and keeps the typed text', async ({ page, app }) => {
  await open(page, app);
  await caretAfter(page, paragraph(page, 'Results text.'), 'Results text.');
  await page.keyboard.type(' Mine.');
  writeFileSync(join(app.workspace, FILE), DOCUMENT.replace('Results text.', 'Theirs.'));
  const dialog = page.getByRole('dialog', { name: /changed on disk/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep my version' }).click();
  await expect.poll(() => app.read(FILE)).toBe(DOCUMENT.replace('Results text.', 'Results text. Mine.'));
  // a change from outside to an unmodified document just appears
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved');
  // past the quiet period that follows our own writes
  await page.waitForTimeout(6000);
  writeFileSync(join(app.workspace, FILE), DOCUMENT.replace('Results text.', 'From outside.'));
  await expect(paragraph(page, 'From outside.')).toBeVisible();
});

test('falls back to source for what it cannot show, and keeps the position between modes', async ({ page, app }) => {
  await open(page, app);
  await expect(block(page, 'keep me too')).toContainText('edited as source');
  await paragraph(page, 'Results text.').click();
  await page.getByRole('radio', { name: 'Source' }).click();
  await expect(page.locator('.status-bar')).toContainText(`Ln ${DOCUMENT.split('\n').indexOf('Results text.') + 1},`);
  await page.getByRole('radio', { name: 'Split' }).click();
  await page.getByRole('button', { name: 'Edit visually beside the PDF' }).click();
  await expect(block(page, 'Results text.')).toHaveClass(/is-selected/);
  const inspector = page.getByRole('complementary', { name: 'Block inspector' });
  await page.getByRole('button', { name: 'Properties' }).click();
  await inspector.getByRole('button', { name: 'Edit source' }).click();
  await page.getByRole('textbox', { name: 'Block source' }).fill('Results \\emph{source} text.');
  await page.getByRole('button', { name: 'Done' }).click();
  expect(await saved(page, app)).toBe(DOCUMENT.replace('Results text.', 'Results \\emph{source} text.'));
  await compile(page);
  await page.getByRole('button', { name: 'Properties' }).click();
  await inspector.getByRole('button', { name: 'Show in PDF' }).click();
  await expect(page.getByTestId('synctex-highlight').first()).toBeVisible();
});

test('shows equations and tables, edits a caption and opens their builders', async ({ page, app }) => {
  const source = '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\begin{equation}\\label{eq:a}\n  a = b + 1\n\\end{equation}\n\n\\begin{table}[ht]\n  \\centering\n  \\begin{tabular}{ll}\n    alpha & beta \\\\\n  \\end{tabular}\n  \\caption{Old caption}\n  \\label{tab:a}\n\\end{table}\n\n\\end{document}\n';
  await open(page, app, source);
  const visual = page.getByTestId('visual-editor');
  await expect(visual.locator('.equation-math')).toBeVisible();
  await expect(visual.locator('.equation-number')).toHaveText('(1)');
  await expect(visual.locator('.table-block td')).toHaveText(['alpha', 'beta']);
  await caretAfter(page, visual.getByRole('textbox', { name: 'Table caption' }), 'Old caption');
  await page.keyboard.type(' here');
  expect(await saved(page, app)).toBe(source.replace('Old caption', 'Old caption here'));
  await shot(page, 'visual-floats');
  for (const what of ['equation', 'table']) {
    await block(page, what === 'table' ? 'beta' : '(1)').hover();
    await visual.getByRole('button', { name: `Edit ${what}` }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  expect(app.read(FILE)).toBe(source.replace('Old caption', 'Old caption here'));
});
