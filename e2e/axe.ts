/** axe-core over the page as it is. */
import type { Page } from '@playwright/test';
import axe from 'axe-core';
import { expect } from './fixtures';

interface Found { id: string; help: string; nodes: string[] }

/** Third-party internals that the application cannot mark up. */
const EXCLUDE = ['.monaco-editor', '.monaco-diff-editor'];

export async function audit(page: Page, screen: string): Promise<void> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe.source);
  // colours are only final once transitions have ended
  await page.waitForTimeout(250);
  const found = await page.evaluate(async (exclude) => {
    const runner = (window as unknown as { axe: typeof axe }).axe;
    const result = await runner.run({ exclude }, { resultTypes: ['violations'] });
    return result.violations.map((v): Found => ({
      id: v.id, help: v.help,
      nodes: v.nodes
        // A symbol button shows the typeset symbol, a picture; its name is the symbol's name.
        .filter((n) => !(v.id === 'label-content-name-mismatch' && n.html.includes('palette-item')))
        .slice(0, 4).map((n) => `${n.target.join(' ')} :: ${n.any[0]?.message ?? ''}`),
    })).filter((v) => v.nodes.length);
  }, EXCLUDE);
  expect.soft(found, screen).toEqual([]);
}

