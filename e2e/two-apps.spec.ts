/**
 * The demonstration of the specification's section 34 across both applications, as far as the
 * features exist: a synthetic wind tunnel dataset from import to a compiled manuscript, then a new
 * version of the data, its impact, the review and the new number in the PDF.
 * Snapshots, Supporting Information and the validation report (steps 18 and 20 to 25) do not exist.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { createWorkspace } from '../apps/data-analysis/e2e/fixtures';
import { ANALYSIS_DIST, compile, expect, goToLine, pdfText, ROOT, startServer, test } from './fixtures';

const DATA = '# Synthetic wind tunnel data, for testing only\nalpha,cl,cd,cl_err\n'
  + '-2,-0.101,0.0121,0.01\n0,0.109,0.0110,0.01\n2,0.318,0.0118,0.01\n4,0.522,0.0142,0.01\n'
  + '6,0.731,0.0184,0.01\n8,0.905,0.0250,0.01\n';
const MANUSCRIPT = [
  '\\documentclass{article}', '\\usepackage{graphicx}', '\\begin{document}', '\\section{Results}',
  'All data here are synthetic.', '', 'The lift slope is ', '', '', '', '', '', '\\end{document}', '',
].join('\n');

test.skip(!process.env.LITCIUS_PYTHON, 'needs LITCIUS_PYTHON for the Data Analysis worker');

async function publishResults(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const explorer = page.getByRole('navigation', { name: 'Workspace contents' });
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(join(tmp, 'windtunnel.csv'));
  await expect(wizard.getByLabel('Unit of alpha')).toBeVisible();
  await wizard.getByLabel('Unit of alpha').fill('deg');
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Data of windtunnel' })).toBeVisible();

  await page.getByRole('button', { name: 'New pipeline' }).click();
  await page.getByLabel('Name of the pipeline').fill('linear-range');
  await page.getByLabel('Operation').selectOption('filter');
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByLabel('Keep rows where').fill('alpha <= 6');
  await page.getByRole('button', { name: 'Save pipeline' }).click();
  await expect(page.getByRole('heading', { name: 'Pipeline linear-range' })).toBeVisible();
  await page.getByLabel('Name of the processed dataset').fill('linear');
  await page.getByRole('button', { name: 'Run pipeline' }).click();
  await expect(page.getByRole('grid', { name: 'Processed data' })).toBeVisible();

  await explorer.getByRole('button', { name: /^linear Current/ }).click();
  await page.getByRole('tab', { name: 'Analysis' }).click();
  await page.getByRole('tab', { name: 'Regression' }).click();
  await page.getByLabel('Predictor (x)').selectOption('alpha');
  await page.getByLabel('Response (y)').selectOption('cl');
  await page.getByRole('button', { name: 'Compute' }).click();
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result.getByText('Assumptions')).toBeVisible();
  await page.getByRole('button', { name: 'Publish…', exact: true }).click();
  const values = page.getByRole('dialog', { name: 'Publish results' });
  await values.getByLabel('Name of the result (identifier)').fill('lift');
  await values.getByLabel('coefficient:alpha', { exact: true }).check();
  await values.getByLabel('Macro name of coefficient:alpha').fill('liftSlope');
  await values.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(values).toBeHidden();

  await explorer.getByRole('button', { name: /^linear Current/ }).click();
  await page.getByRole('tab', { name: 'Analysis' }).click();
  await page.getByRole('tab', { name: 'Regression' }).click();
  await page.getByLabel('Predictor (x)').selectOption('alpha');
  await page.getByLabel('Response (y)').selectOption('cl');
  await page.getByRole('button', { name: 'Compute' }).click();
  await page.getByRole('region', { name: 'Result', exact: true }).getByRole('button', { name: 'Publish as table…' }).click();
  const table = page.getByRole('dialog', { name: 'Publish a table' });
  await table.getByLabel('Name of the table (identifier)').fill('lift-table');
  await table.getByLabel('Rules').selectOption('plain');
  await table.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(table).toBeHidden();

  await page.getByRole('button', { name: 'New figure' }).click();
  await page.getByRole('button', { name: 'Add a series' }).click();
  const series = page.getByRole('group', { name: 'Series 1' });
  await series.getByLabel('Data').selectOption('linear');
  await series.getByLabel('x column').selectOption('alpha');
  await series.getByRole('combobox', { name: 'y column' }).selectOption('cl');
  const preview = page.getByRole('region', { name: 'Preview', exact: true });
  await expect(preview.getByText('Preview up to date')).toBeVisible();
  await preview.getByLabel('Name of the figure (identifier)').fill('lift-curve');
  await preview.getByRole('button', { name: 'Publish' }).click();
  await expect(explorer.getByRole('button', { name: /^lift-curve Current/ })).toBeVisible();
}

let tmp = '';

test('from a data file to a reviewed claim in the compiled manuscript, across both applications', async ({ page, app: _tex, context }) => {
  test.setTimeout(180_000);
  tmp = mkdtempSync(join(tmpdir(), 'litcius-two-apps-'));
  writeFileSync(join(tmp, 'windtunnel.csv'), DATA);
  const analysis = await startServer(['--analysis', '--worker', join(ROOT, 'worker')], ANALYSIS_DIST);
  const lab = await context.newPage();
  page.setDefaultTimeout(60_000);
  lab.setDefaultTimeout(60_000);
  const workspace = join(analysis.server.workspace, 'study');
  const read = (path: string) => analysis.server.read(join('study', path));
  const slope = () => /\\newcommand\{\\liftSlope\}\{([^}]*)\}/.exec(read('results/values/lift.tex'))![1]!;
  try {
    // steps 1 to 7: Data Analysis
    await lab.addInitScript(() => localStorage.setItem('litcius.settings', JSON.stringify({ language: 'en' })));
    await lab.goto(analysis.server.appUrl);
    await createWorkspace(lab, { dir: analysis.server.workspace, workspace, file: () => '', read });
    await publishResults(lab);
    const before = slope();
    mkdirSync(join(workspace, 'paper'));
    writeFileSync(join(workspace, 'paper/main.tex'), MANUSCRIPT);

    // steps 8 and 9: into the manuscript, and compile
    await page.bringToFront();
    await page.getByRole('button', { name: /Open folder/ }).click();
    await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(join(workspace, 'paper'));
    await page.keyboard.press('Enter');
    await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Research artifacts' }).click();
    await page.getByRole('button', { name: 'Review access…' }).click();
    await page.getByRole('dialog', { name: 'Allow this project to use a research workspace?' }).getByRole('button', { name: 'Allow access' }).click();
    const card = (id: string) => page.getByTestId(`artifact-${id}`);
    const saved = () => read('paper/main.tex');
    const lineOf = (text: string) => saved().split('\n').findIndex((l) => l.includes(text)) + 1;

    await goToLine(page, 7);
    await card('lift-macros').getByRole('button', { name: /^Insert/ }).click();
    await page.getByRole('dialog', { name: 'Choose a value' }).getByRole('button', { name: /liftSlope(?!Unc|Unit)/ }).first().click();
    await expect.poll(saved).toContain('The lift slope is \\liftSlope{}');
    await goToLine(page, lineOf('The lift slope is'));
    await page.keyboard.type(' per degree.');
    await page.keyboard.press('Control+S');
    await expect.poll(saved).toContain('\\liftSlope{} per degree.');
    await goToLine(page, lineOf('\\end{document}') - 2);
    await card('lift-table').getByRole('button', { name: /^Insert/ }).click();
    await expect.poll(saved).toContain('lift-table.tex');
    await goToLine(page, lineOf('\\end{document}') - 1);
    await card('lift-curve').getByRole('button', { name: /^Insert/ }).click();
    await expect.poll(saved).toContain('lift-curve.pdf');
    await compile(page);
    await expect(pdfText(page).first()).toContainText(before, { timeout: 30_000 });
    await expect(pdfText(page).first()).toContainText('synthetic');

    // step 10: where the figure comes from
    await goToLine(page, lineOf('lift-curve.pdf'));
    await page.keyboard.press('Control+Alt+P');
    const provenance = page.getByRole('region', { name: 'Provenance' });
    await expect(provenance).toContainText('windtunnel');
    // the panel names the pipeline that selected the rows; its filter is in that file, not shown here
    await expect(provenance).toContainText('linear-range');

    // the sentence is linked to the value it states
    await page.getByRole('tab', { name: 'Impact and claims' }).click();
    const panel = page.getByRole('tabpanel', { name: 'Impact and claims' });
    await goToLine(page, lineOf('The lift slope is'));
    await page.keyboard.press('Control+Alt+K');
    const dialog = page.getByRole('dialog', { name: 'Link to evidence' });
    await expect(dialog.locator('blockquote')).toContainText('The lift slope is');
    await dialog.getByRole('checkbox', { name: /^lift-values|lift.*values/i }).first().check();
    await dialog.getByRole('combobox', { name: /Value of/ }).selectOption('liftSlope');
    await dialog.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(panel.getByRole('region', { name: 'Unchanged' })).toContainText('lift slope');

    // steps 11 to 14: a new version of the data, and everything computed again
    await lab.bringToFront();
    const explorer = lab.getByRole('navigation', { name: 'Workspace contents' });
    await explorer.getByRole('region', { name: 'Datasets' }).getByRole('button', { name: /^windtunnel Current/ }).click();
    await lab.getByRole('button', { name: 'Import new version…' }).click();
    const again = lab.getByRole('dialog', { name: 'Import a new version of windtunnel' });
    writeFileSync(join(tmp, 'windtunnel-2.csv'), DATA.replace('6,0.731', '6,0.797'));
    await again.getByLabel('Data file').fill(join(tmp, 'windtunnel-2.csv'));
    await again.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(explorer.getByRole('button', { name: /^linear Stale/ })).toBeVisible();
    await expect(lab.getByRole('region', { name: 'Impact report' }).getByText(/paper\/main\.tex/).first()).toBeVisible();
    await lab.getByRole('button', { name: 'Regenerate all' }).click();
    await expect(lab.getByText('Everything is current')).toBeVisible();
    const after = slope();
    expect(after).not.toBe(before);

    // steps 15 to 17: Litcius TeX shows the impact, and the claim is reviewed
    await page.bringToFront();
    const review = panel.getByRole('region', { name: 'Review required' });
    await panel.getByRole('button', { name: 'Refresh' }).click();
    await expect(review).toContainText('lift slope', { timeout: 30_000 });
    await expect(panel.getByTestId('impact-lift-values')).toContainText(before);
    await expect(panel.getByTestId('impact-lift-values')).toContainText(after);
    await review.getByTestId('claim-row').click();
    const detail = panel.getByRole('region', { name: 'Claim', exact: true });
    await expect(detail).toContainText(before);
    await expect(detail).toContainText(after);
    await detail.getByRole('button', { name: 'Mark as reviewed' }).click();
    await expect(detail).toContainText('Last reviewed');

    // step 19: the new number is in the PDF
    await compile(page);
    await expect(pdfText(page).first()).toContainText(after, { timeout: 30_000 });
    await expect(pdfText(page).first()).not.toContainText(before);
  } finally {
    analysis.stop();
    rmSync(tmp, { recursive: true, force: true });
  }
});
