/** Moving a figure's block, by keyboard and by dragging, over real builds. */
import { join } from 'node:path';
import { compile, createProject, expect, test } from './fixtures';

/** a 1x1 red PNG */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const FIGURE = String.raw`\begin{figure}[h]
  \centering
  \includegraphics[width=2cm]{red}
  \caption{A red square.}\label{fig:red}
\end{figure}`;
const doc = (...blocks: string[]) => `\\documentclass{article}
\\usepackage{graphicx}
\\begin{document}
${blocks.join('\n\n')}
\\end{document}
`;
const HEAD = String.raw`\section{Intro}`;
const ALPHA = 'Alpha is the first paragraph.';
const BETA = 'Beta is the second paragraph.';

test('moves a figure between paragraphs with the keyboard and the mouse', async ({ page, app }) => {
  await createProject(page, app, 'move', 'Blank');
  const { id: projectId } = await app.rpc<{ id: string }>('projectOpen', { root: join(app.workspace, 'move') });
  await app.rpc('fsWriteBinary', { projectId, path: 'red.png', base64: PIXEL, overwrite: false });
  const read = () => app.rpc<{ text: string; rev: string }>('fsReadText', { projectId, path: 'main.tex' });
  const source = async () => (await read()).text;
  const start = doc(HEAD, ALPHA, BETA, FIGURE);
  await app.rpc('fsWriteText', { projectId, path: 'main.tex', text: start, baseRev: (await read()).rev });
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('Beta');
  await compile(page);
  await page.getByRole('button', { name: 'Layout edit' }).click();
  const inspector = page.getByRole('region', { name: 'Layout inspector' });
  await inspector.getByRole('combobox', { name: 'Figure', exact: true }).selectOption({ index: 1 });
  const settled = async (text: string) => {
    await expect.poll(source, { timeout: 60_000 }).toBe(text);
    await expect(inspector).toContainText('The figure is where it was put.', { timeout: 60_000 });
  };

  const up = inspector.getByRole('button', { name: 'Move up' });
  await expect(up).toBeEnabled();
  await up.focus();
  await page.keyboard.press('Enter');
  await settled(doc(HEAD, ALPHA, FIGURE, BETA));

  const outline = page.locator('.layout-box[aria-pressed="true"]');
  const over = page.locator('.layout-drop.is-over');
  const dragToEnd = async () => {
    await expect(inspector.getByRole('button', { name: 'Move down' })).toBeEnabled();
    const box = (await outline.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 20);
    const line = (await page.locator('.layout-drop').last().boundingBox())!;
    await page.mouse.move(line.x + 30, line.y + 2, { steps: 3 });
    await expect(over).toContainText('after the paragraph starting “Beta');
  };
  await dragToEnd();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(over).toHaveCount(0);
  expect(await source()).toBe(doc(HEAD, ALPHA, FIGURE, BETA));
  await dragToEnd();
  await page.mouse.up();
  await settled(start);
});
