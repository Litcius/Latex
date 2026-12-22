import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const system = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: 2,
  reporter: [['list']],
  use: {
    viewport: { width: 1440, height: 900 },
    trace: 'off',
    launchOptions: existsSync(system) ? { executablePath: system } : {},
  },
});
