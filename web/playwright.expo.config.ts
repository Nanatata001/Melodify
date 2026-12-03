import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/expo",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:4180",
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "expo-chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm --prefix ../app run web -- --port 4180 --offline",
    env: {
      EXPO_PUBLIC_MELODIFY_API_BASE: "https://api.melodify.test",
      EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID: "fixture.apps.googleusercontent.com",
    },
    url: "http://127.0.0.1:4180",
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
