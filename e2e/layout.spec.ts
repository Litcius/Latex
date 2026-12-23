/** Layout Edit mode over a real build: outlines, selection, recompiling. */
import { join } from 'node:path';
import { audit } from './axe';
import { compile, createProject, expect, type Server, test } from './fixtures';
import type { Page } from '@playwright/test';

/** a 1x1 red PNG */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const DOCUMENT = String.raw`\documentclass{article}
\usepackage{graphicx}
\begin{document}
Text before.
\begin{figure}[ht]
  \centering
  \includegraphics[width=0.5\linewidth]{red}
  \caption{A red square.}\label{fig:red}
\end{figure}
\end{document}
`;

async function prepare(page: Page, app: Server, name: string): Promise<(text: string) => Promise<void>> {
  await createProject(page, app, name, 'Blank');
  const { id: projectId } = await app.rpc<{ id: string }>('projectOpen', { root: join(app.workspace, name) });
  await app.rpc('fsWriteBinary', { projectId, path: 'red.png', base64: PIXEL, overwrite: false });
  const write = async (text: string) => {
    const { rev } = await app.rpc<{ rev: string }>('fsReadText', { projectId, path: 'main.tex' });
    await app.rpc('fsWriteText', { projectId, path: 'main.tex', text, baseRev: rev });
    await expect(page.locator('.monaco-editor .view-lines').first()).toContainText(text.includes('Another') ? 'Another' : 'Text');
  };
  await write(DOCUMENT);
  return write;
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ settings: { theme } });

    test('selects a figure in Layout Edit mode and keeps it after recompiling', async ({ page, app }) => {
      const write = await prepare(page, app, `layout-${theme}`);
      await compile(page);
      await expect(page.locator('.pdf-page canvas').first()).toBeVisible();
      const outline = page.getByRole('button', { name: 'Figure fig:red, main.tex line 5' });
      await expect(outline).toHaveCount(0);

      await page.getByRole('button', { name: 'Layout edit' }).click();
      await expect(outline).toBeVisible();
      // the outline encloses the picture and caption on the page
      const [box, sheet] = [(await outline.boundingBox())!, (await page.locator('.pdf-page').first().boundingBox())!];
      expect(box.width).toBeGreaterThan(sheet.width * 0.4);
      expect(box.x).toBeGreaterThan(sheet.x);

      await outline.focus();
      await page.keyboard.press('Enter');
      await expect(outline).toHaveAttribute('aria-pressed', 'true');
      const inspector = page.getByRole('region', { name: 'Layout inspector' });
      await expect(inspector).toContainText('fig:red');
      await expect(inspector).toContainText('main.tex:5');
      await expect(inspector).toContainText('0.5\\linewidth');
      await audit(page, `layout edit, ${theme}`);
      await page.keyboard.press('Escape');
      await expect(outline).toHaveAttribute('aria-pressed', 'false');
      await outline.click();

      await write(DOCUMENT.replace('Text before.', 'Another paragraph.\n\nText before.'));
      await expect(inspector.getByRole('status')).toContainText('source changed');
      await compile(page);
      // same element, two lines further down
      const moved = page.getByRole('button', { name: 'Figure fig:red, main.tex line 7' });
      await expect(moved).toHaveAttribute('aria-pressed', 'true');
      await expect(inspector).toContainText('main.tex:7');

      await page.getByRole('button', { name: 'View', exact: true }).click();
      await expect(page.locator('.layout-box')).toHaveCount(0);
      await expect(inspector).toHaveCount(0);
    });
  });
}
