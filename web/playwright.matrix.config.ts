import { defineConfig, devices } from '@playwright/test';
import expo from './playwright.expo.config';

// Run explicitly with --config playwright.matrix.config.ts after installing all three browsers.
export default defineConfig({
  ...expo,
  outputDir: 'test-results/matrix',
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
