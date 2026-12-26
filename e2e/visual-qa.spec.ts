/**
 * Visual mode against one realistic document (e2e/data/visual-qa.tex): the file is left as it
 * is, edits change only their own bytes, Korean input arrives once, and the numbers shown are
 * the ones TeX prints.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { compile, createProject, expect, ROOT, type Server, test } from './fixtures';

const FILE = 'doc/main.tex';
const DOCUMENT = readFileSync(join(ROOT, 'e2e/data/visual-qa.tex'), 'utf8');

async function open(page: Page, app: Server, source: string): Promise<void> {
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, FILE), source);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('A document for checking');
  await mode(page, 'Visual');
}

async function mode(page: Page, name: 'Source' | 'Visual'): Promise<void> {
  await page.getByRole('radio', { name, exact: true }).click();
  if (name === 'Visual') await expect(page.getByTestId('visual-editor')).toBeVisible();
  else await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
}

/** The file once autosave has caught up. */
async function saved(page: Page, app: Server): Promise<string> {
  await page.waitForTimeout(150);
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved');
  return app.read(FILE);
}

const visual = (page: Page) => page.getByTestId('visual-editor');
const textbox = (page: Page, name: string, has: string) => visual(page).getByRole('textbox', { name, exact: true }).filter({ hasText: has }).first();

/** Blocks are only drawn near the view: brings the one with `has` there. */
async function reach(page: Page, has: string | RegExp) {
  const scroller = visual(page).locator('.visual-scroll');
  await scroller.evaluate((n) => (n.scrollTop = 0));
  const found = visual(page).locator('.block').filter({ hasText: has }).first();
  for (let i = 0; i < 100; i++) {
    // a block at the very edge of what is drawn can go again as heights are measured
    await page.waitForTimeout(100);
    if (await found.count()) {
      await found.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => undefined);
      await page.waitForTimeout(100);
      if (await found.count()) break;
    }
    await scroller.evaluate((n) => (n.scrollTop = n.scrollTop + n.clientHeight >= n.scrollHeight - 2 ? 0 : n.scrollTop + 400));
  }
  return found;
}

/** Puts the caret right after `after` inside a text editor. */
async function caretAfter(page: Page, box: ReturnType<typeof textbox>, after: string): Promise<void> {
  await box.click({ position: { x: 2, y: 4 } });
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
  await page.waitForTimeout(50);
}

for (const [name, source] of [['LF', DOCUMENT], ['CRLF', DOCUMENT.replace(/\n/g, '\r\n')]] as const) {
  test(`leaves the file byte for byte as it was after switching modes (${name})`, async ({ page, app }) => {
    await open(page, app, source);
    for (let i = 0; i < 5; i++) {
      if (i) await mode(page, 'Visual');
      // caret into a paragraph, a list and the bibliography, without typing
      for (const has of ['was high', 'Weigh the sample', 'TeXbook']) await (await reach(page, has)).locator('.ProseMirror').last().click();
      await mode(page, 'Source');
    }
    await page.keyboard.press('Control+s');
    expect(await saved(page, app)).toBe(source);
  });

  test(`changes only the edited bytes, and undoes them across modes (${name})`, async ({ page, app }) => {
    const eol = name === 'CRLF' ? '\r\n' : '\n';
    await open(page, app, source);
    const steps: string[] = [source];
    const step = async (from: string, to: string) => {
      const before = steps[steps.length - 1]!;
      expect(before).toContain(from);
      steps.push(before.replace(from, to));
      await expect.poll(() => app.read(FILE)).toBe(steps[steps.length - 1]);
    };

    await caretAfter(page, textbox(page, 'Paragraph', 'colored'), 'colored');
    await page.keyboard.type('ish');
    await step('{colored text}', '{coloredish text}');
    await (await reach(page, 'Theory')).locator('.ProseMirror').click();
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await step('\\section{Theory}', '\\section{Theory!}');
    await reach(page, 'Weigh the sample');
    await caretAfter(page, textbox(page, 'List item', 'Heat'), 'Heat it.');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Cool');
    await step(`\\item Heat it.${eol}`, `\\item Heat it.${eol}    \\item Cool${eol}`);
    await reach(page, 'TeXbook');
    await caretAfter(page, textbox(page, 'Bibliography entry', 'TeXbook'), '1984');
    await page.keyboard.type('a');
    await step('1984.', '1984a.');

    // an equation and a table, through their properties
    await reach(page, /\(2\)/);
    await visual(page).locator('.block').filter({ has: page.locator('.equation-rows') }).first().click({ position: { x: 4, y: 4 } });
    const inspector = page.getByRole('complementary', { name: 'Block inspector' });
    await inspector.getByLabel('Numbered').uncheck();
    steps.push(steps[steps.length - 1]!.replace('\\begin{align}', '\\begin{align*}').replace('\\end{align}', '\\end{align*}'));
    await expect.poll(() => app.read(FILE)).toBe(steps[steps.length - 1]);
    await (await reach(page, 'Optimization of the conditions')).click({ position: { x: 4, y: 4 } });
    await inspector.getByLabel('Placement').fill('t');
    await inspector.getByLabel('Placement').press('Enter');
    await step('\\begin{table}[h]', '\\begin{table}[t]');

    // every step back and forward again, from both modes
    const final = steps[steps.length - 1]!;
    await mode(page, 'Source');
    await page.locator('.monaco-editor .view-lines').first().click();
    for (let i = 0; i < 40 && (await saved(page, app)) !== source; i++) await page.keyboard.press('Control+z');
    expect(await saved(page, app)).toBe(source);
    await mode(page, 'Visual');
    await visual(page).locator('.block').first().click({ position: { x: 4, y: 4 } });
    for (let i = 0; i < 40 && (await saved(page, app)) !== final; i++) await page.keyboard.press('Control+y');
    expect(await saved(page, app)).toBe(final);
  });
}

test('takes Korean from an input method once, with Backspace, Enter, digits and paste', async ({ page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, app, DOCUMENT);
  const session = await page.context().newCDPSession(page);
  const compose = async (...steps: string[]) => {
    for (const s of steps) await session.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length });
  };
  const commit = (text: string) => session.send('Input.insertText', { text });
  let expected = DOCUMENT;
  const is = async (from: string, to: string) => {
    expected = expected.replace(from, to);
    await expect.poll(() => app.read(FILE)).toBe(expected);
  };

  const box = textbox(page, 'Paragraph', '한국어 문단');
  await caretAfter(page, box, '한국어 문단입니다.');
  await page.keyboard.type(' ');
  // Backspace inside a syllable takes back one letter of it, and can end the composition
  await compose('ㅅ', '시', '실', '시', 'ㅅ', '');
  await compose('ㅇ', '온', '올');
  await compose('오');
  await commit('오');
  await compose('ㄴ', '느', '늘');
  await commit('늘');
  await page.keyboard.type(' 25');
  await compose('ㄷ', '도');
  await commit('도');
  await is('한국어 문단입니다.', '한국어 문단입니다. 오늘 25도');
  // Backspace after the composition removes whole characters, and typing continues there
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await compose('ㅂ', '번');
  await commit('번');
  await is('오늘 25도', '오늘 2번');
  await page.evaluate(() => navigator.clipboard.writeText(' 붙여넣기 3회 50%'));
  await page.keyboard.press('Control+v');
  await is('오늘 2번', '오늘 2번 붙여넣기 3회 50\\%');
  // Enter right after a composition splits there, once, and keeps the syllable
  await compose('ㄲ', '끝');
  await commit('끝');
  await page.keyboard.press('Enter');
  await compose('ㅅ', '새');
  await commit('새');
  await page.keyboard.type(' 1');
  // the space at the split goes, the text after it stays behind what is typed
  await is('50\\% ', '50\\%끝\n\n새 1');

  // the same in a list item and a heading
  await reach(page, '둘째 항목');
  await caretAfter(page, textbox(page, 'List item', '둘째'), '둘째 항목');
  await compose('ㅇ', '을');
  await commit('을');
  await page.keyboard.press('Enter');
  await compose('ㅅ', '세');
  await commit('세');
  await is('\\item 둘째 항목\n', '\\item 둘째 항목을\n  \\item 세\n');
  await (await reach(page, 'Results')).locator('.heading .ProseMirror').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await compose('ㄱ', '결');
  await commit('결');
  await is('\\section{Results}', '\\section{Results 결}');
});

/** What Visual mode shows, in document order, after scrolling through all of it. */
async function shown(page: Page) {
  await page.setViewportSize({ width: 1440, height: 12000 });
  await visual(page).locator('.visual-scroll').evaluate((n) => (n.scrollTop = 0));
  await expect(visual(page).locator('.bibliography')).toBeVisible();
  await page.waitForTimeout(300);
  return {
    equations: await visual(page).locator('.equation-number').allTextContents(),
    floats: await visual(page).locator('.float-number').allTextContents(),
    bibliography: await visual(page).locator('.bib-number').allTextContents(),
    refs: await visual(page).locator('.chip-ref, .chip-cite').allTextContents(),
  };
}

const EXPECTED = {
  equations: ['(1)', '(2)', '(3)', '', '', '(4)', '', '(A)', '', '(5)', '(6)', '(7a)', '(7b)', '(8)', '(9)', '(10)', '(11)'],
  floats: ['Table 1', 'Figure 1'],
  bibliography: ['[1]', '[2]'],
  refs: ['[1]', '[2, 1]', '(2)', '(3)', '5', 'Table 1', 'fig. 1', '(A)', '7', '(7b)', '1', '? eq:none'],
};

test('shows the numbers TeX prints, follows references and reports a broken brace', async ({ page, app }) => {
  // what this machine can compile: without kotex and chemfig's parts, the same structure in another font
  const has = (file: string) => {
    try {
      return !!execFileSync('kpsewhich', [file]).toString().trim();
    } catch {
      return false;
    }
  };
  let source = DOCUMENT;
  if (!has('kotex.sty')) source = `% !TeX program = xelatex\n${source.replace('\\usepackage{kotex}', '\\usepackage{fontspec}\\setmainfont{WenQuanYi Zen Hei}')}`;
  if (!has('simplekv.tex')) source = source.replace('\\usepackage{chemfig}', '').replace('\\chemfig{*6(-=-=(-OH)-=)}', 'ring');
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, FILE), source);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('TeX program');
  await mode(page, 'Visual');

  // from the source alone
  expect(await shown(page)).toEqual(EXPECTED);
  await mode(page, 'Source');
  await compile(page);
  await mode(page, 'Visual');
  expect(await shown(page)).toEqual(EXPECTED);
  // and they are what the build wrote down
  const aux = app.read('doc/.litcius/build/main.aux');
  const number = (label: string) => new RegExp(`\\\\newlabel\\{${label}\\}\\{\\{\\{?([^{}]*)`).exec(aux)?.[1];
  expect(['eq:gibbs', 'eq:constant', 'eq:long', 'tab:optimization', 'fig:yield', 'eq:tagged', 'eq:pair', 'eq:pb', 'sec:intro', 'eq:u'].map(number))
    .toEqual(['2', '3', '5', '1', '1', 'A', '7', '7b', '1', '10']);
  expect(/\\bibcite\{knuth1984\}\{2\}/.test(aux)).toBe(true);

  const dir = process.env.LITCIUS_SHOTS;
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of dir ? ['light', 'dark'] : []) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    for (const [part, has] of [['top', 'was high'], ['middle', 'A broken one'], ['end', 'TeXbook']] as const) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await reach(page, has);
      await page.screenshot({ path: join(dir!, `qa-${part}-${theme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // a reference goes to its target, a link asks before it leaves
  await (await reach(page, 'A broken one')).locator('.chip-ref', { hasText: 'fig. 1' }).click();
  await expect(visual(page).locator('.block.is-selected')).toContainText('Yield against temperature');
  await (await reach(page, 'More at')).locator('.chip-link').first().click();
  const dialog = page.getByRole('dialog', { name: 'External link' });
  await expect(dialog).toContainText('https://example.org/notes');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // a removed closing brace is reported with file and line
  await mode(page, 'Source');
  const broken = source.replace('\\section{Theory}\\label', '\\section{Theory\\label');
  writeFileSync(join(app.workspace, FILE), broken);
  // the editor picks up the change from disk
  await page.waitForTimeout(2000);
  await compile(page, 'failed');
  const problems = page.getByRole('list', { name: 'Build problems' });
  await expect(problems).toContainText(/main\.tex:\d+/);
  await expect(problems.locator('.problem-error').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy errors' })).toBeVisible();
});

test('takes numbers it cannot count from the last build, and otherwise shows none', async ({ page, app }) => {
  const source = String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
\setcounter{equation}{4}

See \eqref{eq:set} and \cite{key}, not \ref{nowhere}.

\begin{align}
a &= 1 \label{eq:set} \\
b &= 2
\end{align}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
  await createProject(page, app, 'doc', 'Blank');
  writeFileSync(join(app.workspace, 'doc/refs.bib'), '@book{key, author={A. Writer}, title={Notes}, publisher={P}, year={2000}}\n');
  writeFileSync(join(app.workspace, FILE), source);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('setcounter');
  await mode(page, 'Visual');
  const chips = visual(page).locator('.chip-ref, .chip-cite');
  await expect(chips).toHaveText(['(eq:set)', '[key]', '? nowhere']);
  await expect(visual(page).locator('.equation-number')).toHaveText(['', '']);
  await compile(page);
  await expect(chips).toHaveText(['(5)', '[1]', '? nowhere']);
  await expect(visual(page).locator('.equation-number')).toHaveText(['(5)', '']);
});
