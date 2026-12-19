import { expect, test, type Page } from '@playwright/test';

for (const width of [320, 768, 1440]) {
  test(`navigation and score remain usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('tab', { name: 'หน้าหลัก', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'พิณ 3 สาย (เปล่า)', exact: true }).click();
    const fret = page.getByRole('button', { name: 'สาย 1 (สูง) F4 · A4', exact: true });
    await expect(fret).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await expect(page.getByRole('tab', { name: 'หน้าหลัก', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('static routes and a missing project survive direct loading and refresh', async ({ page }) => {
  const text = (value: string) => (p: Page) => p.getByText(value, { exact: true }).first();
  const button = (name: string) => (p: Page) => p.getByRole('button', { name, exact: true });
  for (const [url, marker] of [
    ['/account', text('การตั้งค่า')],
    ['/new', text('ที่มาของเสียง')],
    ['/project/missing-test-id', (p: Page) => p.getByRole('heading', { name: 'เริ่มโปรเจกต์ใหม่', exact: true })],
    ['/score', button('เรียงนิ้วอัตโนมัติ (Smart Fingering)')],
    ['/studio', button('เครื่องมือเพิ่มเติม')],
    ['/publish', button('ส่งออกและดาวน์โหลด')],
  ] as const) {
    const response = await page.goto(url);
    expect(response?.status()).toBe(200);
    await expect(marker(page)).toBeVisible();
    const reloaded = await page.reload();
    expect(reloaded?.status()).toBe(200);
    await expect(marker(page)).toBeVisible();
  }
});
