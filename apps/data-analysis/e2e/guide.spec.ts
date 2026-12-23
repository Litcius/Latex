/** Follows the experiment of docs/user-guide/data-analysis.md, so that the guide stays true. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorkspace, expect, shot, test } from './fixtures';

const temperature = (min: number) => (22 + 58 * Math.exp(-min / 18) + [0.11, -0.14, 0.08, -0.05, 0.06][(min / 2) % 5]!).toFixed(2);
const DATA = `time,temperature,temperature_err\nmin,degC,degC\n${Array.from({ length: 16 }, (_, i) => `${i * 2},${temperature(i * 2)},0.1`).join('\n')}\n`;

test('the guide: a cup of water cooling, from file to manuscript', async ({ page, app }) => {
  await createWorkspace(page, app);
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(app.file('cooling.csv', DATA));
  await expect(wizard.getByLabel('Unit of time')).toHaveValue('min');
  await wizard.getByLabel('Uncertainty of temperature', { exact: true }).selectOption('column');
  await wizard.getByLabel('Uncertainty column of temperature').selectOption('temperature_err');
  await shot(page, 'g1-import');
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Data of cooling' })).toBeVisible();

  await page.getByRole('button', { name: 'New pipeline' }).click();
  await page.getByLabel('Name of the pipeline').fill('seconds');
  await page.getByLabel('Operation').selectOption('convert_unit');
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByRole('combobox', { name: 'Column', exact: true }).fill('time');
  await page.getByLabel('To unit').fill('s');
  await page.getByLabel('Operation').selectOption('derive');
  await page.getByRole('button', { name: 'Add step' }).click();
  const derive = page.getByRole('listitem', { name: /Step 2/ });
  await derive.getByLabel('New column').fill('excess');
  await derive.getByLabel('Expression').fill('temperature - 22');
  await derive.getByLabel('Unit', { exact: true }).fill('degC');
  await page.getByRole('button', { name: 'Save pipeline' }).click();
  await expect(page.getByRole('heading', { name: 'Pipeline seconds' })).toBeVisible();
  await page.getByLabel('Name of the processed dataset').fill('cooling-s');
  await page.getByRole('button', { name: 'Run pipeline' }).click();
  await expect(page.getByRole('grid', { name: 'Processed data' })).toBeVisible();

  const explorer = page.getByRole('navigation', { name: 'Workspace contents' });
  await explorer.getByRole('button', { name: /^cooling-s Current/ }).click();
  await page.getByRole('tab', { name: 'Analysis' }).click();
  await page.getByRole('tab', { name: 'Curve fit' }).click();
  await page.getByLabel('Response (y)').selectOption('excess');
  await page.getByLabel('Predictor (x)').selectOption('time');
  await page.getByRole('combobox', { name: 'Weights' }).selectOption('column');
  await page.getByLabel('Weight column').selectOption('temperature_err');
  await page.getByRole('button', { name: 'Compute' }).click();
  await expect(page.getByRole('region', { name: 'Convergence' })).toContainText('Yes');
  await shot(page, 'g2-fit');
  await page.getByRole('button', { name: 'Publish…', exact: true }).click();
  const publish = page.getByRole('dialog', { name: 'Publish results' });
  await publish.getByLabel('coefficient:b', { exact: true }).check();
  await publish.getByLabel('Macro name of coefficient:b').fill('coolingRate');
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(publish).toBeHidden();
  expect(app.read('results/values/cooling-s-fit.tex')).toContain('\\newcommand{\\coolingRate}');

  await page.getByRole('button', { name: 'New figure' }).click();
  await page.getByRole('button', { name: 'Add a series' }).click();
  const first = page.getByRole('group', { name: 'Series 1' });
  await first.getByLabel('Data').selectOption('cooling-s');
  await first.getByRole('combobox', { name: 'Kind' }).selectOption('errorbar');
  await first.getByLabel('x column').selectOption('time');
  await first.getByRole('combobox', { name: 'y column' }).selectOption('excess');
  await first.getByLabel('y error column').selectOption('temperature_err');
  await page.getByRole('button', { name: 'Add a series' }).click();
  const second = page.getByRole('group', { name: 'Series 2' });
  await second.getByRole('combobox', { name: 'Kind' }).selectOption('fit');
  await second.getByRole('combobox', { name: 'Model' }).selectOption('exponential');
  const preview = page.getByRole('region', { name: 'Preview', exact: true });
  await expect(preview.getByText('Preview up to date')).toBeVisible();
  await preview.getByLabel('Name of the figure (identifier)').fill('cooling-curve');
  await shot(page, 'g3-figure');
  await preview.getByRole('button', { name: 'Publish' }).click();
  await expect(explorer.getByRole('button', { name: /^cooling-curve Current/ })).toBeVisible();

  mkdirSync(join(app.workspace, 'paper'));
  writeFileSync(join(app.workspace, 'paper/main.tex'), '\\documentclass{article}\n\\input{linked/results/values/cooling-s-fit.tex}\n\\begin{document}\n\\section{Results}\nThe cooling coefficient is \\coolingRate{}.\n\\end{document}\n');
  await explorer.getByRole('region', { name: 'Datasets' }).getByRole('button', { name: /^cooling Current/ }).click();
  await page.getByRole('button', { name: 'Import new version…' }).click();
  const again = page.getByRole('dialog', { name: 'Import a new version of cooling' });
  await again.getByLabel('Data file').fill(app.file('again.csv', DATA.replace(/\n10,[\d.]+/, '\n10,55.00')));
  await again.getByRole('button', { name: 'Import', exact: true }).click();
  const impact = page.getByRole('region', { name: 'Impact report' });
  await expect(impact.getByText(/paper\/main\.tex:5/)).toBeVisible();
  await page.getByRole('button', { name: 'Regenerate all' }).click();
  await expect(impact.getByRole('group', { name: 'Values of cooling-s-fit-model' }).getByRole('row', { name: /^b / })).toContainText('%');
  await shot(page, 'g4-impact');
});
