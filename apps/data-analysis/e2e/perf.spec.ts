/**
 * Times with large data. Not part of the usual run: LITCIUS_PERF=1. A "long task" is work that
 * blocks the window; the longest one seen during each action is reported beside its time.
 */
import type { Page } from '@playwright/test';
import { createWorkspace, expect, shot, test } from './fixtures';

const table = (rows: number) => `t,signal\n${Array.from({ length: rows }, (_, i) => `${i},${(Math.sin(i / 5000) + (i % 97) / 500).toFixed(5)}`).join('\n')}\n`;

declare global { interface Window { longest: number } }

async function measure(page: Page, name: string, act: () => Promise<unknown>): Promise<void> {
  await page.evaluate(() => { window.longest = 0; });
  const start = Date.now();
  await act();
  const time = Date.now() - start;
  await page.waitForTimeout(300);
  console.log(`PERF ${name}: ${time} ms, longest block ${Math.round(await page.evaluate(() => window.longest))} ms`);
}

for (const rows of [200_000, 1_000_000]) {
  test(`${rows} rows: import, scroll, plot`, async ({ page, app }) => {
    test.skip(!process.env.LITCIUS_PERF, 'set LITCIUS_PERF=1');
    test.setTimeout(900_000);
    await page.evaluate(() => {
      window.longest = 0;
      new PerformanceObserver((list) => { for (const e of list.getEntries()) window.longest = Math.max(window.longest, e.duration); }).observe({ type: 'longtask' });
    });
    await createWorkspace(page, app);
    const file = app.file('big.csv', table(rows));
    await page.getByRole('button', { name: 'Import data' }).first().click();
    const wizard = page.getByRole('dialog', { name: 'Import data' });
    const importButton = wizard.getByRole('button', { name: 'Import', exact: true });
    await measure(page, `${rows} preview`, async () => {
      await wizard.getByLabel('Data file').fill(file);
      await expect(importButton).toBeEnabled({ timeout: 300_000 });
    });
    const grid = page.getByRole('grid', { name: 'Data of big' });
    await measure(page, `${rows} import and first rows`, async () => {
      await importButton.click();
      await expect(grid.getByRole('gridcell').first()).toBeVisible({ timeout: 300_000 });
    });
    await grid.focus();
    await measure(page, `${rows} jump to the last row`, async () => {
      await page.keyboard.press('Control+End');
      await expect(grid.getByRole('rowheader', { name: String(rows), exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(grid.getByRole('gridcell', { name: String(rows - 1), exact: true })).toBeVisible({ timeout: 60_000 });
    });
    await measure(page, `${rows} scroll to the middle`, async () => {
      await grid.evaluate((g) => { g.scrollTop = g.scrollHeight / 2; });
      await expect.poll(async () => Number(await grid.getByRole('rowheader').nth(12).textContent()), { timeout: 60_000 }).toBeGreaterThan(rows * 0.3);
    });
    await measure(page, `${rows} forty page-downs`, async () => {
      for (let i = 0; i < 40; i += 1) await page.keyboard.press('PageDown');
      await expect(grid.locator('[aria-selected="true"]')).toBeVisible();
    });
    await shot(page, `60-grid-${rows}`);

    await page.getByRole('button', { name: 'New figure' }).click();
    const preview = page.getByRole('region', { name: 'Preview', exact: true });
    const series = page.getByRole('group', { name: 'Series 1' });
    await measure(page, `${rows} first preview (scatter)`, async () => {
      await page.getByRole('button', { name: 'Add a series' }).click();
      await expect(preview.getByText('Preview up to date').or(preview.getByRole('alert')).or(preview.getByRole('button', { name: /Draw/ }))).toBeVisible({ timeout: 600_000 });
    });
    console.log(`PERF ${rows} scatter says: ${await preview.getByRole('alert').or(preview.getByRole('status').first()).first().textContent()}`);
    await measure(page, `${rows} histogram preview`, async () => {
      await series.getByRole('combobox', { name: 'Kind' }).selectOption('histogram');
      await expect(preview.getByText('Preview up to date')).toBeVisible({ timeout: 600_000 });
    });
    await measure(page, `${rows} typing while a preview is drawn`, async () => {
      await page.getByRole('textbox', { name: 'Title' }).pressSequentially('A long title typed quickly', { delay: 20 });
    });
    await shot(page, `61-figure-${rows}`);
  });
}
