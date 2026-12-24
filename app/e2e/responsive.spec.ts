import { expect, test, type Locator, type Page } from '@playwright/test';

const MEDIUM_MIN = 600;
const PHONE_MAX = 768;
const TOUCH_TARGET = 44;

// v1.3 "Apple Glass" shell: four workspace tabs in the top bar; settings sits behind the gear.
const destinations = [
  { tab: 'หน้าหลัก', control: (p: Page) => p.getByRole('button', { name: 'ฟังตัวอย่างลายพิณทันที', exact: true }) },
  { tab: 'Studio', control: (p: Page) => p.getByRole('button', { name: 'เครื่องมือเพิ่มเติม', exact: true }) },
  // On phones Smart Fingering lives in the Tools sheet; 'ลบตัวท้าย' is in the toolbar on every size.
  { tab: 'โน้ต', control: (p: Page) => p.getByRole('button', { name: 'ลบตัวท้าย', exact: true }) },
  { tab: 'ส่งออก', control: (p: Page) => p.getByRole('button', { name: 'ส่งออกและดาวน์โหลด', exact: true }) },
];

function navigation(page: Page) {
  return page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: 'หน้าหลัก', exact: true }) });
}

async function expectInsideViewport(page: Page, control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect.soft(box.x, 'control starts inside viewport').toBeGreaterThanOrEqual(0);
  expect.soft(box.x + box.width, 'control ends inside viewport').toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  expect.soft(await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  ), 'page has no horizontal overflow').toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }));
  await page.route('**/api/health', (route) =>
    route.fulfill({ json: { status: 'ok', youtube_import_enabled: false } }),
  );
  await page.goto('/');
});

test('top bar holds four workspace tabs and the account controls', async ({ page }) => {
  const { width } = page.viewportSize()!;
  const nav = navigation(page);
  const tabs = nav.getByRole('tab');
  await expect(tabs).toHaveText(destinations.map(({ tab }) => tab));
  await expect(nav.getByRole('tab', { name: 'หน้าหลัก', exact: true })).toHaveAttribute('aria-selected', 'true');

  const boxes = await Promise.all((await tabs.all()).map(async (tab) => {
    await expect(tab).toBeInViewport();
    return (await tab.boundingBox())!;
  }));
  const [first, ...rest] = boxes;
  if (width < PHONE_MAX) {
    expect(first.y, 'phone navigation sits in the bottom bar').toBeGreaterThan(page.viewportSize()!.height / 2);
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(56);
  } else expect(first.y, 'navigation sits at the top').toBeLessThan(140);
  for (const [index, box] of rest.entries()) {
    expect(box.y).toBeCloseTo(first.y, 0);
    expect(box.x).toBeGreaterThan(boxes[index].x);
  }
  if (width < MEDIUM_MIN) {
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(TOUCH_TARGET);
  }

  for (const name of ['อัปโหลด / ลิงก์', 'บัญชีและการตั้งค่า']) {
    await expectInsideViewport(page, page.getByRole('button', { name, exact: true }).first());
  }

  for (const { tab, control } of destinations) {
    const destination = nav.getByRole('tab', { name: tab, exact: true });
    await destination.click();
    await expect(destination).toHaveAttribute('aria-selected', 'true');
    await expectInsideViewport(page, control(page));
  }

  // Stop-all shows only while something plays, and the bar must still fit then.
  const stopAll = page.getByRole('button', { name: 'หยุดทั้งหมด', exact: true });
  await expect(stopAll).toHaveCount(0);
  await nav.getByRole('tab', { name: 'หน้าหลัก', exact: true }).click();
  await page.getByRole('button', { name: 'ฟังตัวอย่างลายพิณทันที', exact: true }).click();
  await expectInsideViewport(page, stopAll);
  // The demo is about 3 s, so it may end before a click lands: the button must go either way.
  await stopAll.click({ timeout: 2000 }).catch(() => {});
  await expect(stopAll).toHaveCount(0, { timeout: 15000 });
});

test('upload opens the new-project flow and its file picker fits', async ({ page }) => {
  await page.getByRole('button', { name: 'อัปโหลด / ลิงก์', exact: true }).first().click();
  await expect(page).toHaveURL(/\/new/);
  await expectInsideViewport(page, page.getByRole('button', { name: 'เลือกไฟล์เสียงหรือวิดีโอ', exact: true }));
});

test('the account menu opens settings and privacy, and its language choice switches the whole shell', async ({ page }) => {
  await page.getByRole('button', { name: 'บัญชีและการตั้งค่า', exact: true }).click();
  await page.getByRole('button', { name: 'ตั้งค่า', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'การตั้งค่า', exact: true })).toBeVisible();

  const openPrivacy = page.getByRole('button', { name: 'เปิดนโยบายความเป็นส่วนตัว', exact: true });
  await openPrivacy.click();
  const privacyHeading = page.getByRole('heading', { name: 'นโยบายความเป็นส่วนตัว', exact: true });
  await expect(privacyHeading).toBeVisible();
  await page.getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(privacyHeading).toBeHidden();
  await expectInsideViewport(page, openPrivacy);

  await page.getByRole('button', { name: 'บัญชีและการตั้งค่า', exact: true }).click();
  await page.getByRole('radio', { name: /English/ }).click();
  await expect(page.getByRole('tab', { name: 'Home', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Account and settings', exact: true }).click();
  await page.getByRole('radio', { name: /ไทย/ }).click();
  await expect(navigation(page).getByRole('tab', { name: 'หน้าหลัก', exact: true })).toBeVisible();
});
