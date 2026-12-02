import { expect, test } from '@playwright/test';

test('keyboard can navigate from a sample into the score and back', async ({ page }) => {
  await page.goto('/explore');
  const sample = page.getByRole('button', { name: 'ฝึกฝึกแท็บกีตาร์' });
  await sample.focus();
  await expect(sample).toBeFocused();
  await page.keyboard.press('Enter');
  const fret = page.getByRole('button', { name: /^สาย 2 ช่อง 10,/ });
  await expect(fret).toBeVisible();
  await fret.focus();
  await expect(fret).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'กลับ', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'กลับ', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'คลังตัวอย่าง' })).toBeVisible();
});

test('form exposes labelled inputs and required consent', async ({ page }) => {
  await page.goto('/new');
  await expect(page.getByRole('textbox', { name: 'ชื่อท่อน' })).toBeVisible();
  const button = page.getByRole('button', { name: 'ถอดโน้ต', exact: true });
  await expect(button).toBeDisabled();
  await expect(page.getByText(/ยังขาด/)).toContainText('ยินยอมส่งเสียง');
});

test('keyboard tab order reaches the sample button', async ({ page }) => {
  await page.goto('/explore');
  const sample = page.getByRole('button', { name: 'ฝึกฝึกแท็บกีตาร์' });
  let reached = false;
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    if (await sample.evaluate((element) => element === document.activeElement)) {
      reached = true;
      break;
    }
  }
  expect(reached).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByText('ฝึกแท็บกีตาร์', { exact: true })).toBeVisible();
});

