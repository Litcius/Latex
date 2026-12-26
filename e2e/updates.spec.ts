import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, startServer, test } from './fixtures';

/** A release list on this computer, standing in for GitHub. */
async function releases() {
  const release = {
    tag_name: 'v9.0.0', draft: false, prerelease: false, published_at: '2026-12-23T00:00:00Z',
    assets: ['latest-tex.json', 'Litcius.TeX_9.0.0_x64-setup.exe', 'litcius-tex_9.0.0_amd64.deb',
      'Litcius.TeX_9.0.0_aarch64.dmg', 'Litcius.TeX_9.0.0_x64.dmg'].map((name) => ({ name, state: 'uploaded' })),
  };
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    response.end(JSON.stringify([release]));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close: () => server.close() };
}

test('a newer version is announced, can be skipped, and the check turned off', async ({ page }) => {
  const fake = await releases();
  const { server, stop } = await startServer(['--update-api', fake.url]);
  await page.addInitScript(() => {
    if (!localStorage.getItem('litcius.settings')) localStorage.setItem('litcius.settings', JSON.stringify({ language: 'en' }));
  });
  await page.goto(server.appUrl);
  const notice = page.getByRole('status').filter({ hasText: '9.0.0 is available' });
  await expect(notice).toBeVisible();
  // A browser cannot replace itself: only the page is offered.
  await expect(notice.getByRole('button', { name: 'Open download page' })).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Update now' })).toHaveCount(0);
  await notice.getByRole('button', { name: 'Skip this version' }).press('Enter');
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await page.waitForTimeout(4000);
  await expect(notice).toHaveCount(0);
  expect(fake.requests).toHaveLength(1);

  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByLabel('Check for updates automatically').uncheck();
  await page.evaluate(() => localStorage.removeItem('litcius.updates'));
  await page.reload();
  await page.waitForTimeout(4000);
  expect(fake.requests).toHaveLength(1);
  // Asking still works.
  await page.getByRole('button', { name: 'Settings' }).click();
  await dialog.getByRole('button', { name: 'Check now' }).click();
  await expect(dialog.getByText('9.0.0 is available')).toBeVisible();
  expect(fake.requests).toHaveLength(2);
  stop();
  fake.close();
});
