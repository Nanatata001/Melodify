import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }));
  await page.route('**/api/health', (route) =>
    route.fulfill({ json: { status: 'ok', youtube_import_enabled: false } }),
  );
});

test('a signed-out phone user can edit the demo score and reach every workspace', async ({ page }) => {
  await page.goto('/');

  const nav = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: 'หน้าหลัก', exact: true }) });
  const tab = (name: string) => nav.getByRole('tab', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const noteChips = page.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });

  await expect(nav.getByRole('tab')).toHaveText(['หน้าหลัก', 'Studio', 'โน้ต & หน้ากระดาษ', 'ส่งออก']);
  await expect(tab('หน้าหลัก')).toHaveAttribute('aria-selected', 'true');
  await expect(button('ฟังตัวอย่างลายพิณทันที')).toBeVisible();

  await tab('โน้ต & หน้ากระดาษ').click();
  await expect(tab('โน้ต & หน้ากระดาษ')).toHaveAttribute('aria-selected', 'true');
  const before = await noteChips.count();
  expect(before).toBeGreaterThan(0);
  await button('ลบตัวท้าย').click();
  await expect(noteChips).toHaveCount(before - 1);
  await button('สาย 1 (สูง) F5 · A4').click();
  await expect(noteChips).toHaveCount(before);

  await tab('Studio').click();
  await expect(button('เครื่องมือเพิ่มเติม')).toBeVisible();

  await tab('ส่งออก').click();
  await expect(button('ส่งออกและดาวน์โหลด')).toBeEnabled();

  await button('ตั้งค่า').click();
  await expect(page.getByRole('heading', { name: 'การตั้งค่า', exact: true })).toBeVisible();

  await tab('หน้าหลัก').click();
  await expect(tab('หน้าหลัก')).toHaveAttribute('aria-selected', 'true');
});
