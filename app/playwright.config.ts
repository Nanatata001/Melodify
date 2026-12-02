import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4181',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'android-mobile-web-viewport',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 412, height: 915 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2.625,
      },
    },
  ],
  webServer: {
    command: 'npm run web -- --port 4181 --clear --offline',
    url: 'http://127.0.0.1:4181',
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      EXPO_PUBLIC_MELODIFY_API_BASE: 'http://127.0.0.1:4321',
      EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID: 'playwright-fixture.apps.googleusercontent.com',
    },
  },
});
