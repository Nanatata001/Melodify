import { defineConfig, devices } from '@playwright/test';

/**
 * Responsive matrix: phones (portrait only — the app is portrait-locked), tablets in both
 * orientations (Android 16 may ignore the lock on large screens), and desktop web.
 */
const RESPONSIVE_VIEWPORTS: { name: string; width: number; height: number; touch: boolean }[] = [
  { name: 'phone-320x640', width: 320, height: 640, touch: true },
  { name: 'phone-375x667', width: 375, height: 667, touch: true },
  { name: 'phone-412x915', width: 412, height: 915, touch: true },
  { name: 'tablet-768x1024', width: 768, height: 1024, touch: true },
  { name: 'tablet-820x1180', width: 820, height: 1180, touch: true },
  { name: 'tablet-1024x768', width: 1024, height: 768, touch: true },
  { name: 'desktop-1280x800', width: 1280, height: 800, touch: false },
  { name: 'desktop-1440x900', width: 1440, height: 900, touch: false },
];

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
    // Start with the first-run tour closed, so its overlay does not cover what the specs click.
    storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:4181', localStorage: [
      { name: 'melodify.v13.workspace.v1', value: JSON.stringify({ prefs: { coachDismissed: true } }) },
    ] }] },
  },
  projects: [
    { name: 'csp', testMatch: /csp\.spec\.ts/, timeout: 120_000, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    {
      name: 'android-mobile-web-viewport',
      testMatch: /mobile-smoke\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 412, height: 915 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2.625,
      },
    },
    ...RESPONSIVE_VIEWPORTS.map((v) => ({
      name: v.name,
      testMatch: /(responsive|a11y)\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: v.width, height: v.height },
        isMobile: v.touch && v.width < 1024,
        hasTouch: v.touch,
      },
    })),
    ...RESPONSIVE_VIEWPORTS.filter((v) => v.name === 'phone-412x915' || v.name === 'desktop-1440x900').map((v) => ({
      name: `visual-${v.name}`,
      testMatch: /(visual|popups)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: v.width, height: v.height }, isMobile: v.touch, hasTouch: v.touch },
    })),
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
