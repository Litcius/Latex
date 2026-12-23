/** Layout Edit mode writing to the source: real builds, one edit at a time. */
import { join } from 'node:path';
import { audit } from './axe';
import { compile, createProject, expect, type Server, test } from './fixtures';
import type { Page } from '@playwright/test';

/** a 1x1 red PNG, so the picture is square */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const DOCUMENT = String.raw`\documentclass{article}
\usepackage{graphicx}
\begin{document}
\vspace*{0.55\textheight}
See Figure~\ref{fig:red}.
\begin{figure}[ht]
  \centering % keep me
  \includegraphics[width=0.3\linewidth, clip]{red}
  \caption{A red square.}
  \label{fig:red}
\end{figure}
\end{document}
`;

async function open(page: Page, app: Server, name: string) {
  await createProject(page, app, name, 'Blank');
  const { id: projectId } = await app.rpc<{ id: string }>('projectOpen', { root: join(app.workspace, name) });
  await app.rpc('fsWriteBinary', { projectId, path: 'red.png', base64: PIXEL, overwrite: false });
  const read = () => app.rpc<{ text: string; rev: string }>('fsReadText', { projectId, path: 'main.tex' });
  await app.rpc('fsWriteText', { projectId, path: 'main.tex', text: DOCUMENT, baseRev: (await read()).rev });
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('keep me');
  await compile(page);
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  await page.getByRole('button', { name: 'Layout edit' }).click();
  const inspector = page.getByRole('region', { name: 'Layout inspector' });
  await inspector.getByRole('combobox', { name: 'Figure', exact: true }).selectOption({ index: 1 });
  const source = async () => (await read()).text;
  /** the edit is written, compiled and matched again */
  const settled = async (part: string) => {
    await expect.poll(source, { timeout: 60_000 }).toContain(part);
    await expect(inspector.getByRole('status').first()).toContainText('Figures found', { timeout: 60_000 });
  };
  return { inspector, source, settled, read, projectId };
}

const handle = (page: Page) => page.getByRole('button', { name: /^Resize red:/ });
const outlineWidth = async (page: Page) => (await page.locator('.layout-box[aria-pressed="true"]').boundingBox())!.width;
const pictureWidth = async (page: Page) => (await page.locator('.layout-part').first().boundingBox())!.width;

test('resizes by dragging and by keyboard, with one edit each, and undoes it', async ({ page, app }) => {
  const { inspector, source, settled } = await open(page, app, 'resize');
  const before = await pictureWidth(page);
  const at = async () => {
    const box = (await handle(page).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };

  // Escape while dragging changes nothing
  const [x, y] = await at();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 10);
  await expect(page.locator('.layout-preview')).toContainText('pt wide');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.layout-preview')).toHaveCount(0);
  expect(await source()).toBe(DOCUMENT);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + before * 0.5, y, { steps: 5 });
  // nothing is written before the release
  expect(await source()).toBe(DOCUMENT);
  await page.mouse.up();
  await settled('width=0.45\\linewidth, clip]{red}');
  expect(await source()).toBe(DOCUMENT.replace('0.3\\linewidth', '0.45\\linewidth'));
  await expect.poll(() => pictureWidth(page)).toBeGreaterThan(before * 1.4);
  await audit(page, 'layout editing');

  await handle(page).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await settled('width=0.405\\linewidth');

  await inspector.getByRole('button', { name: 'Undo' }).click();
  await settled('width=0.45\\linewidth');
  await inspector.getByRole('button', { name: 'Undo' }).click();
  await settled('width=0.3\\linewidth');
  expect(await source()).toBe(DOCUMENT);
  await inspector.getByRole('button', { name: 'Redo' }).click();
  await settled('width=0.45\\linewidth');

  // the source editor holds the same steps
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(source, { timeout: 30_000 }).toBe(DOCUMENT);
});

test('says when LaTeX moved the figure, and edits placement, alignment, caption and label', async ({ page, app }) => {
  const { inspector, source, settled } = await open(page, app, 'inspect');
  const width = inspector.getByRole('textbox', { name: 'Width' });
  await width.fill('0.9\\linewidth');
  await width.press('Enter');
  await settled('width=0.9\\linewidth, clip]{red}');
  await expect(inspector).toContainText('LaTeX moved the figure from page 1 to page 2.');
  await inspector.getByRole('button', { name: 'Original size' }).click();
  await settled('\\includegraphics[clip]{red}');

  await inspector.getByRole('combobox', { name: 'Placement' }).selectOption('t');
  await settled('\\begin{figure}[t]');
  await expect(inspector).toContainText('preferences');
  await inspector.getByRole('combobox', { name: 'Alignment' }).selectOption('left');
  await settled('\\raggedright % keep me');

  const caption = inspector.getByRole('textbox', { name: 'Caption' });
  await caption.fill('A \\emph{small} square.');
  await inspector.getByRole('button', { name: 'Apply' }).and(page.locator('form:has(textarea) button')).click();
  await settled('\\caption{A \\emph{small} square.}');

  const label = inspector.getByRole('textbox', { name: 'Label' });
  await label.fill('fig:square');
  await label.press('Enter');
  await settled('\\label{fig:square}');
  expect(await source()).toContain('See Figure~\\ref{fig:square}.');
  await expect(inspector).toContainText('1 references were updated.');
  await expect(label).toHaveValue('fig:square');
});

test('offers to revert an edit that does not compile, and refuses a changed file', async ({ page, app }) => {
  const { inspector, source, settled, read, projectId } = await open(page, app, 'failing');
  const caption = inspector.getByRole('textbox', { name: 'Caption' });
  await caption.fill('\\nosuchcommand');
  await inspector.locator('form:has(textarea) button').click();
  await expect(inspector.getByRole('alert')).toContainText('did not compile', { timeout: 60_000 });
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
  await inspector.getByRole('button', { name: 'Revert the change' }).click();
  await settled('\\caption{A red square.}');
  expect(await source()).toBe(DOCUMENT);
  await expect(inspector.getByRole('alert')).toHaveCount(0);

  const changed = DOCUMENT.replace('See', 'Now see');
  await app.rpc('fsWriteText', { projectId, path: 'main.tex', text: changed, baseRev: (await read()).rev });
  await expect(inspector.getByRole('status').first()).toContainText('source changed');
  await expect(handle(page)).toHaveCount(0);
  await expect(inspector.getByRole('group', { name: 'Edit' })).toHaveCount(0);
  expect(await source()).toBe(changed);
  expect(await outlineWidth(page)).toBeGreaterThan(0);
});
