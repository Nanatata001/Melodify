import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/community/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
});

test('home, community and sample practice work in a phone viewport', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByText('ถอดลายจากเสียง ฝึกช้าทีละท่อน แล้วแก้โน้ตให้ตรงกับที่เราเล่น')).toBeVisible();
  await expect(page.getByRole('button', { name: 'ถอดลายใหม่' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'เขียนโน้ตเอง' })).toBeVisible();
  await expect(page.getByText('ชุมชน')).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(() =>
    document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(hasHorizontalOverflow).toBe(false);

  await page.getByText('ชุมชน', { exact: true }).click();

  await expect(page.getByRole('heading', { name: 'คลังชุมชน' })).toBeVisible();
  await expect(page.getByText('ยังไม่มีผลงานสาธารณะตรงกับคำค้น ลองค้นคำอื่นหรือกลับมาดูภายหลัง')).toBeVisible();
  await expect(page.getByText('ตัวอย่างเหล่านี้ไม่ใช่ผลงานจากคลังสาธารณะ')).toBeVisible();
  await expect(page.getByRole('button', { name: 'ฝึกอินโทร' })).toBeVisible();
  await page.getByRole('button', { name: 'ฝึกอินโทร' }).click();

  await expect(page.getByRole('heading', { name: 'อินโทร' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'เลือกช่วงฝึกโดยแตะโน้ตเริ่มต้นและปลายช่วง' })).toBeVisible();
  await expect(page.getByRole('button', { name: /ช่วงถัดไป/ })).toBeVisible();
});
