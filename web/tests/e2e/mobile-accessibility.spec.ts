import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/config.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/health", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto("/");
});

test("mobile timeline controls remain visible while scrolling", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="studio"]').click();
  const header = page.locator("#studioTracksList .track-header").first();
  const scroller = page.locator(".timeline-card .scroll-x-shell");
  await expect(header).toBeVisible();
  const before = await header.boundingBox();
  await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  const after = await header.boundingBox();
  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
  expect(after!.x).toBeGreaterThanOrEqual(0);
});

test("modal traps tab navigation and restores focus when closed", async ({ page }) => {
  const trigger = page.locator("#btnUploadTop");
  await trigger.click();
  const modal = page.locator("#uploadModal");
  await expect(modal).toBeVisible();
  const first = modal.locator('[data-close-modal="uploadModal"]').first();
  await expect(modal.locator("#uploadLinkInput")).toBeFocused();
  await first.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(modal.locator("#btnConfirmUpload")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("score controls and upload destination follow language choice", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator("#btnHeaderMenu").click();
  await page.locator("#langMenuBtn").click();
  await page.locator('.lang-option[data-lang="en"]').click();
  await page.locator('.nav-tab[data-tab="score"]').click();
  await expect(page.locator("#btnTabStyleStd")).toHaveText("Standard TAB");
  await expect(page.locator('[data-sit-tab="fret"]')).toHaveText("Phin fretboard");
  await expect(page.locator("#btnScoreZoomIn")).toHaveAttribute("aria-label", "Zoom in");
  await expect(page.locator("#btnScoreLoopA")).toHaveAttribute("aria-label", "Set loop start A");
  await page.locator("#btnUploadTop").click();
  await expect(page.getByRole("group", { name: "Import destination" })).toBeVisible();
  await expect(page.locator('#uploadModal [data-close-modal="uploadModal"]').first()).toHaveAttribute("aria-label", "Close");
});
