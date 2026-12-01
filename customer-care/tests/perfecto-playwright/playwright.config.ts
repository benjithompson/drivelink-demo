import { defineConfig } from '@playwright/test';
import { careUrl } from './perfecto';

// The same flow on both versions of the Care Console. The locators use the visible labels
// (roles, labels, text), which are the same on classic and next (tests/ab-comparison/README.md).
// One worker: one Perfecto browser session at a time.
export default defineConfig({
  testDir: './tests',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // A Perfecto desktop browser takes up to 2 minutes to start.
  timeout: 4 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    viewport: { width: 1440, height: 1000 },
    // A trace holds the WebSocket URL, and the URL holds the security token.
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'classic', use: { browserName: 'chromium', baseURL: careUrl() } },
    { name: 'next', use: { browserName: 'chromium', baseURL: `${careUrl()}next/` } },
  ],
});
