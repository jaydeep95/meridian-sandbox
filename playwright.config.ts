import { defineConfig, devices } from '@playwright/test';

/**
 * Phase 4 config.
 *
 * IMPORTANT: this suite is NOT expected to be all-green. The sandbox deliberately
 * contains broken, obsolete and flaky specs so the automation estate looks like a
 * real one. `pnpm verify:health` is the check that matters -- it asserts each
 * spec's ACTUAL runtime outcome matches its true health in ground truth.
 *
 * retries: 0 on purpose. Retrying would mask the flaky assets, which are exactly
 * what an automation-health evaluation needs to be able to see.
 */
export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/support/globalSetup.ts',
  fullyParallel: false,
  workers: 4,
  retries: 0,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  use: {
    baseURL: process.env.MERIDIAN_WEB_URL ?? 'http://localhost:5173',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
