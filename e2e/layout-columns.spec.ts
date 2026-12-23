/** A two-column document: moving a compound figure, its parts, and spanning both columns. */
import { join } from 'node:path';
import { compile, createProject, expect, test } from './fixtures';

/** a 1x1 red PNG */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const part = (name: string) => `  \\begin{subfigure}{.45\\linewidth}
    \\includegraphics[width=\\textwidth]{${name}}\\caption{The ${name} one}
  \\end{subfigure}`;
const figure = (env: string, first: string, second: string) => `\\begin{${env}}[h]
  \\centering
${part(first)}
  \\hfill
${part(second)}
  \\caption{Two squares.}\\label{fig:two}
\\end{${env}}`;
const doc = (...blocks: string[]) => `\\documentclass[twocolumn]{article}
\\usepackage{graphicx}
\\usepackage{subcaption}
\\begin{document}
${blocks.join('\n\n')}
\\end{document}
`;
const ALPHA = 'Alpha is the first paragraph.';
const BETA = 'Beta is the second paragraph.';

test('moves a figure in two columns, reorders its parts and spans both columns', async ({ page, app }) => {
  await createProject(page, app, 'columns', 'Blank');
  const { id: projectId } = await app.rpc<{ id: string }>('projectOpen', { root: join(app.workspace, 'columns') });
  for (const name of ['sqa', 'sqb']) await app.rpc('fsWriteBinary', { projectId, path: `${name}.png`, base64: PIXEL, overwrite: false });
  const read = () => app.rpc<{ text: string; rev: string }>('fsReadText', { projectId, path: 'main.tex' });
  const source = async () => (await read()).text;
  await app.rpc('fsWriteText', { projectId, path: 'main.tex', text: doc(ALPHA, BETA, figure('figure', 'sqa', 'sqb')), baseRev: (await read()).rev });
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('Beta');
  await compile(page);
  await page.getByRole('button', { name: 'Layout edit' }).click();
  const inspector = page.getByRole('region', { name: 'Layout inspector' });
  await inspector.getByRole('combobox', { name: 'Figure', exact: true }).selectOption({ index: 1 });
  const settled = async (text: string) => {
    await expect.poll(source, { timeout: 60_000 }).toBe(text);
    await expect(inspector.getByRole('status').first()).toContainText('Figures found', { timeout: 60_000 });
  };

  await inspector.getByRole('button', { name: 'Move up' }).click();
  await settled(doc(ALPHA, figure('figure', 'sqa', 'sqb'), BETA));
  await expect(inspector).toContainText('The figure is where it was put.');

  await inspector.getByRole('button', { name: 'Swap parts 1 and 2' }).click();
  await settled(doc(ALPHA, figure('figure', 'sqb', 'sqa'), BETA));

  const outline = page.locator('.layout-box[aria-pressed="true"]');
  const narrow = (await outline.boundingBox())!.width;
  await inspector.getByRole('checkbox', { name: 'Across both columns (figure*)' }).click();
  await settled(doc(ALPHA, figure('figure*', 'sqb', 'sqa'), BETA));
  await expect(inspector).toContainText('full-width figure at the top of a page');
  await expect.poll(async () => (await outline.boundingBox())!.width).toBeGreaterThan(narrow * 1.8);
});
