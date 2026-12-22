import { createProject, expect, goToLine, test } from './fixtures';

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

test('a command finishing late does not take the focus from the next dialog', async ({ page, app }) => {
  await createProject(page, app, 'late');
  const palette = page.getByRole('combobox', { name: 'Type a command' });
  const command = async (title: string) => {
    await page.keyboard.press('Control+Shift+P');
    await palette.fill(title);
  };
  await goToLine(page, 12);
  await command('Visual mode');
  await page.keyboard.press('Enter');
  await expect(page.locator('[aria-label="Document blocks"]').first()).toBeVisible();
  await command('Source mode');
  // Enter and the next shortcut in one task: the dialog is open again before the command has run
  await palette.evaluate((input) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true, bubbles: true }));
  });
  await expect(page.getByRole('radio', { name: 'Source' })).toBeChecked();
  await page.waitForTimeout(500);
  await expect(palette).toBeFocused();
});
