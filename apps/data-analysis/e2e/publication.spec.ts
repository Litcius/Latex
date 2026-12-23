import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from '../../../e2e/axe';
import type { Page } from '@playwright/test';
import { createWorkspace, expect, shot, test } from './fixtures';

/** An operation of the development server the page is served by. */
const rpc = (page: Page, name: string, args: object) => page.evaluate(async ([n, a]) => {
  const q = new URLSearchParams(location.search);
  const response = await fetch(`${q.get('url')}/rpc/${n}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Litcius-Token': q.get('token')! }, body: a });
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body));
  return body as Record<string, never>;
}, [name, JSON.stringify(args)] as const);

test('a snapshot is checked, what was not done is said, and findings lead to their item', async ({ page, app }) => {
  await createWorkspace(page, app);
  const { workspaceId } = await rpc(page, 'analysisOpen', { root: app.workspace });
  await rpc(page, 'analysisImport', { workspaceId, path: app.file('run.csv', 't,v\n0,1\n1,2\n2,4\n'), artifactId: 'run', metadata: { schemaVersion: '1.0', columns: { t: { description: 'time' } } } });
  await rpc(page, 'analysisPublishFigure', {
    workspaceId, datasets: { run: 'run' }, outputId: 'growth',
    config: { schemaVersion: '1.0', size: { width: 86, height: 60 }, panels: [{ series: [{ type: 'scatter', data: 'run', x: 't', y: 'v' }] }] },
  });
  // the manuscript in a folder of the workspace, where Litcius TeX makes the snapshot
  const paper = join(app.workspace, 'manuscript');
  mkdirSync(paper, { recursive: true });
  writeFileSync(join(paper, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nSee \\ref{fig:none}.\n\\end{document}\n');
  const project = await rpc(page, 'projectOpen', { root: paper });
  const { workspace } = await rpc(page, 'researchStatus', { projectId: project.id });
  await rpc(page, 'researchAllow', { projectId: project.id, root: (workspace as unknown as { root: string }).root, allow: true });
  await rpc(page, 'researchSnapshotCreate', { projectId: project.id, name: 'submission-1' });

  await page.getByRole('button', { name: 'Check for changes' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace contents' }).getByRole('button', { name: /^run / })).toBeVisible();
  await page.getByRole('button', { name: 'Before submitting' }).click();
  await page.getByRole('button', { name: 'Check readiness' }).click();
  const findings = page.getByRole('list', { name: 'Findings' });
  await expect(findings.getByRole('listitem').filter({ hasText: 'A column has no unit' }).first()).toBeVisible();

  await expect(findings.getByRole('listitem').filter({ hasText: 'A cross-reference has no target' })).toContainText('main.tex:3');
  await page.getByRole('button', { name: 'Run the check' }).click();
  await expect(page.getByText('Every output came out the same, byte for byte')).toBeVisible({ timeout: 90_000 });
  const results = page.getByRole('list', { name: 'Results of the check' });
  await expect(results.getByRole('listitem').filter({ hasText: 'Same bytes' }).first()).toBeVisible();
  await expect(page.getByText('Not done by this check: compiling the manuscript')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(/reproducible/i);
  await audit(page, 'before submitting');
  await shot(page, '54-before-submitting');

  await findings.getByRole('button', { name: 'run-metadata' }).first().click();
  await expect(page.getByRole('grid', { name: 'Data of run' })).toBeVisible();
});
