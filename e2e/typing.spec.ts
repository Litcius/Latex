import { createProject, expect, test } from './fixtures';

/**
 * Keys that queue up on a busy machine must not be lost. Sending them without
 * waiting in between, on a throttled CPU, reproduces that deterministically.
 */
test('keys queued behind Go to Line and behind a new line are not lost', async ({ page, app }) => {
  await createProject(page, app, 'typing', 'Blank');
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });

  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+G');
  const quickInput = page.locator('.quick-input-widget input');
  await quickInput.fill(':5');
  await Promise.all([
    page.keyboard.press('Enter'),
    page.keyboard.press('End'),
    page.keyboard.press('Enter'),
    page.keyboard.insertText('MARK'),
  ]);
  await expect(page.locator('.view-line', { hasText: /^MARK$/ })).toBeVisible();

  await Promise.all([page.keyboard.press('Enter'), page.keyboard.type('{')]);
  await expect(page.locator('.view-line', { hasText: /^\{\}$/ })).toBeVisible();
});
