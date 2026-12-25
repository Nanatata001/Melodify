import { defineConfig, devices } from '@playwright/test';

/** Smoothness check on a production build: `npm run export:web && npm run test:perf` (PERF_DIST picks another build). */
export default defineConfig({
  testDir: './e2e',
  testMatch: /perf\.spec\.ts/,
  timeout: 180_000,
  workers: 1,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: 'http://localhost:4199', serviceWorkers: 'block' },
});
