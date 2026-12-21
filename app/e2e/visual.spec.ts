import { expect, test, type Page } from '@playwright/test';

const TABS = [
  { name: 'home', route: '/' },
  { name: 'studio', route: '/studio' },
  { name: 'score', route: '/score' },
  { name: 'publish', route: '/publish' },
];

// Mask clocks and version strings; they change between runs.
const dynamic = (page: Page) => [page.getByText(/\b\d{1,2}:\d{2}\b|\bv\d+(\.\d+)+/)];

// shortcut: baselines are win32-only, regenerate on Linux before enabling in CI.
test.skip(process.platform !== 'win32', 'visual baselines are captured on Windows');

test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }));
  await page.route('**/api/health', (route) => route.fulfill({ json: { status: 'ok', youtube_import_enabled: false } }));
});

for (const t of TABS) {
  test(`visual ${t.name}`, async ({ page }) => {
    await page.goto(t.route);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('tablist').first()).toBeVisible();
    await expect(page).toHaveScreenshot(`${t.name}.png`, {
      mask: dynamic(page), maxDiffPixelRatio: 0.02, animations: 'disabled', caret: 'hide',
    });
  });
}
