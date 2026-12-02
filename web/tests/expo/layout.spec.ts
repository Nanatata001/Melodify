import { expect, test } from '@playwright/test';

for (const width of [320, 768, 1440]) {
  test(`navigation and guitar sample remain usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/explore');
    await expect(page.getByRole('heading', { name: 'คลังตัวอย่าง' })).toBeVisible();
    await page.getByRole('button', { name: 'ฝึกฝึกแท็บกีตาร์' }).click();
    await expect(page.getByText('ฝึกแท็บกีตาร์', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^สาย 2 ช่อง 10,/ })).toBeVisible();
    await expect(page.getByText('! นอกบันไดเสียง')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await expect(page.getByRole('button', { name: /^สาย 2 ช่อง 10,/ })).toBeVisible();
  });
}


test('static routes and a missing project survive direct loading and refresh', async ({ page }) => {
  for (const [url, heading] of [
    ['/explore', 'คลังตัวอย่าง'],
    ['/account', 'การตั้งค่า'],
    ['/new', 'ที่มาของเสียง'],
    ['/project/missing-test-id', 'ไม่พบโปรเจกต์นี้'],
  ] as const) {
    const response = await page.goto(url);
    expect(response?.status()).toBe(200);
    await expect(page.getByText(heading, { exact: true }).first()).toBeVisible();
    const reloaded = await page.reload();
    expect(reloaded?.status()).toBe(200);
    await expect(page.getByText(heading, { exact: true }).first()).toBeVisible();
  }
});

