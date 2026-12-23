import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { audit } from '../../../e2e/axe';
import { type App, createWorkspace, expect, shot, test } from './fixtures';

const CLEAN = 't,y,err,group\n0,2.05,0.1,a\n1,3.25,0.1,b\n2,5.50,0.2,a\n3,8.90,0.3,b\n4,14.9,0.5,a\n5,24.2,0.8,b\n';

async function importData(page: Page, app: App, name: string, text: string): Promise<void> {
  await page.getByRole('button', { name: 'Import data' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import data' });
  await wizard.getByLabel('Data file').fill(app.file(`${name}.csv`, text));
  await wizard.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('grid', { name: `Data of ${name}` })).toBeVisible();
}

test('a published fit opens again in its form, and a new data version shows what it affects', async ({ page, app }) => {
  await createWorkspace(page, app);
  await importData(page, app, 'growth', CLEAN);
  await page.getByRole('tab', { name: 'Analysis' }).click();
  await page.getByRole('tab', { name: 'Curve fit' }).click();
  await page.getByLabel('Predictor (x)').selectOption('t');
  await page.getByLabel('Response (y)').selectOption('y');
  await page.getByLabel(/^Parameters/).fill('a=2[0;10], b=0.5');
  await page.getByLabel('Confidence level').selectOption('0.99');
  await page.getByRole('button', { name: 'Compute' }).click();
  await page.getByRole('button', { name: 'Publish…', exact: true }).click();
  const publish = page.getByRole('dialog', { name: 'Publish results' });
  await publish.getByLabel('Name of the result (identifier)').fill('rate');
  await publish.getByLabel('coefficient:b', { exact: true }).check();
  await publish.getByLabel('Macro name of coefficient:b').fill('growthRate');
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(publish).toBeHidden();
  writeFileSync(join(app.workspace, 'main.tex'), '\\documentclass{article}\n\\input{results/values/rate.tex}\n\\begin{document}\n\\section{Results}\nThe rate is \\growthRate{}.\n\\end{document}\n');

  const explorer = page.getByRole('navigation', { name: 'Workspace contents' });
  await explorer.getByRole('button', { name: /^growth Current/ }).click();
  await explorer.getByRole('button', { name: /^rate-model Current/ }).click();
  await page.getByRole('button', { name: 'Open in its form' }).click();
  await expect(page.getByRole('tab', { name: 'Curve fit' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel(/^Parameters/)).toHaveValue('a=2[0;10], b=0.5');
  await expect(page.getByLabel('Confidence level')).toHaveValue('0.99');
  await page.getByRole('button', { name: 'Publish…', exact: true }).click();
  await expect(publish.getByLabel('Name of the result (identifier)')).toHaveValue('rate');
  await expect(publish.getByLabel('Macro name of coefficient:b')).toHaveValue('growthRate');
  await publish.getByRole('button', { name: 'Cancel' }).click();

  await explorer.getByRole('button', { name: /^growth Current/ }).click();
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'Import new version…' }).click();
  const again = page.getByRole('dialog', { name: 'Import a new version of growth' });
  await again.getByLabel('Data file').fill(app.file('growth-2.csv', CLEAN.replace('24.2', '30.1')));
  await again.getByRole('button', { name: 'Import', exact: true }).click();
  const impact = page.getByRole('region', { name: 'Impact report' });
  await expect(impact.getByText(/main\.tex:5/)).toBeVisible();
  await expect(impact.getByText('Not regenerated yet').first()).toBeVisible();

  await page.getByRole('button', { name: 'Regenerate all' }).click();
  const values = impact.getByRole('group', { name: 'Values of rate-model' });
  await expect(values.getByRole('row', { name: /^b / })).toContainText('%');
  await audit(page, 'impact');
  await shot(page, '50-impact');

});

test('designer: style, annotation, weights, and panels are not dropped unasked', async ({ page, app }) => {
  await createWorkspace(page, app);
  await importData(page, app, 'growth', CLEAN);
  await page.getByRole('button', { name: 'New figure' }).click();
  await page.getByRole('button', { name: 'Add a series' }).click();
  const series = page.getByRole('group', { name: 'Series 1' });
  await series.getByLabel('Line style').selectOption('dashed');
  await series.getByLabel('Line width (pt)').fill('2');
  await series.getByRole('combobox', { name: 'Marker', exact: true }).selectOption('square');
  await page.getByRole('button', { name: 'Add an annotation' }).click();
  const note = page.getByRole('group', { name: 'Annotation 1' });
  await note.getByLabel('x', { exact: true }).fill('1');
  await note.getByLabel('y', { exact: true }).fill('20');
  await note.getByRole('textbox', { name: 'Text' }).fill('onset');
  await series.getByLabel('Kind').selectOption('fit');
  await series.getByRole('combobox', { name: 'Model' }).selectOption('exponential');
  await series.getByRole('combobox', { name: 'Weights' }).selectOption('column');
  await series.getByLabel('Weight column').selectOption('err');
  await series.getByLabel(/^Parameters/).fill('a=2[0;10]');
  const preview = page.getByRole('region', { name: 'Preview', exact: true });
  await expect(preview.getByText('Preview up to date')).toBeVisible();

  await page.getByLabel('Subplots (rows × columns)').selectOption('1×2');
  await page.getByLabel('Panel being edited').selectOption({ label: '2' });
  await page.getByRole('button', { name: 'Add a series' }).click();
  await page.getByRole('group', { name: 'Series 1' }).getByLabel('Kind').selectOption('contour');
  await expect(page.getByLabel('Colour map')).toBeVisible();
  await audit(page, 'designer options');
  await page.getByLabel('Subplots (rows × columns)').selectOption('1×1');
  const ask = page.getByRole('dialog', { name: 'Remove panels?' });
  await expect(ask).toContainText('panel 2');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Subplots (rows × columns)')).toHaveValue('1×2');
  await shot(page, '51-designer');
});
