import { expect, test } from '@playwright/test';

test('keyboard can open the score from a home starter and add a note', async ({ page }) => {
  await page.goto('/');
  const starter = page.getByRole('button', { name: 'พิณ 3 สาย (เปล่า)', exact: true });
  await starter.focus();
  await expect(starter).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: /^โน้ต/ })).toHaveAttribute('aria-selected', 'true');
  const fret = page.getByRole('button', { name: 'สาย 1 (สูง) F4 · A4', exact: true });
  await expect(fret).toBeVisible();
  const chips = page.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });
  const before = await chips.count();
  await fret.focus();
  await expect(fret).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(chips).toHaveCount(before + 1);
  // The new note is selected: ← steps to the previous note and Delete removes it.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  await expect(chips).toHaveCount(before);
});

test('form exposes labelled inputs and required consent', async ({ page }) => {
  await page.goto('/new');
  await expect(page.getByRole('textbox', { name: 'ชื่อท่อน' })).toBeVisible();
  const button = page.getByRole('button', { name: 'ถอดโน้ต', exact: true });
  await expect(button).toBeDisabled();
  await expect(page.getByText(/ยังขาด/)).toContainText('ยินยอมส่งเสียง');
});

test('keyboard tab order reaches the home starter button', async ({ page }) => {
  await page.goto('/');
  const starter = page.getByRole('button', { name: 'กีตาร์ 6 สาย (เปล่า)', exact: true });
  await expect(starter).toBeVisible();
  let reached = false;
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (await starter.evaluate((element) => element === document.activeElement)) {
      reached = true;
      break;
    }
  }
  expect(reached).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: /^โน้ต/ })).toHaveAttribute('aria-selected', 'true');
});
