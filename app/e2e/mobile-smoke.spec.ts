import { expect, test } from '@playwright/test';

import { wav } from './wav';

test.beforeEach(async ({ context }) => {
  await context.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }));
  await context.route('**/api/health', (route) =>
    route.fulfill({ json: { status: 'ok', youtube_import_enabled: false } }),
  );
});

test('a signed-out phone user can edit the demo score and reach every workspace', async ({ page }) => {
  await page.goto('/');

  const nav = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: 'หน้าหลัก', exact: true }) });
  const tab = (name: string) => nav.getByRole('tab', { name, exact: true });
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const noteChips = page.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });

  await expect(nav.getByRole('tab')).toHaveText(['หน้าหลัก', 'Studio', 'โน้ต', 'ส่งออก']);
  await expect(tab('หน้าหลัก')).toHaveAttribute('aria-selected', 'true');
  await expect(button('ฟังตัวอย่างลายพิณทันที')).toBeVisible();

  await tab('โน้ต').click();
  await expect(tab('โน้ต')).toHaveAttribute('aria-selected', 'true');
  await expect(noteChips.first()).toBeVisible();
  const before = await noteChips.count();
  expect(before).toBeGreaterThan(0);
  await button('ลบตัวท้าย').click();
  await expect(noteChips).toHaveCount(before - 1);
  await button('สาย 1 (สูง) F4 · A4').click();
  await expect(noteChips).toHaveCount(before);

  await tab('Studio').click();
  await expect(button('เครื่องมือเพิ่มเติม')).toBeVisible();

  await tab('ส่งออก').click();
  await expect(button(/^ส่งออกและดาวน์โหลด/)).toBeEnabled();
  // toBeEnabled passes even when an overflow:hidden ancestor clips the button.
  const clipped = await button(/^ส่งออกและดาวน์โหลด/).evaluate((el) => {
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowY === 'hidden' && node.scrollHeight > node.clientHeight + 1) return true;
    }
    return false;
  });
  expect(clipped).toBe(false);

  await button('บัญชีและการตั้งค่า').click();
  await button('ตั้งค่า').click();
  await expect(page.getByRole('heading', { name: 'การตั้งค่า', exact: true })).toBeVisible();

  await tab('หน้าหลัก').click();
  await expect(tab('หน้าหลัก')).toHaveAttribute('aria-selected', 'true');
});

test('keyboard entry appends consecutive notes without Escape', async ({ page }) => {
  await page.goto('/score');
  const notes = page.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });
  await expect(notes.first()).toBeVisible();
  const count = await notes.count();
  for (const key of ['a', 's', 'd', 'f', 'g']) await page.keyboard.press(key);
  await expect(notes).toHaveCount(count + 5);
  await expect(notes.last()).toHaveAccessibleName(/G4/);
});

test('phone: a tapped note opens the edit sheet in place of the play bar; practice loops a tapped bar', async ({ page }) => {
  await page.goto('/score');
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

  await expect(button('เล่น')).toBeVisible();
  await button(/^1\. /).click();
  await expect(button('ปิดแผงแก้โน้ต')).toBeVisible();
  await expect(button('เล่น')).toHaveCount(0);
  await button('ปิดแผงแก้โน้ต').click();
  await expect(button('เล่น')).toBeVisible();

  await page.getByText('โหมดฝึก', { exact: true }).click();
  await expect(page.getByText('แตะเลขบาร์เพื่อวนบาร์นั้น', { exact: false })).toBeVisible();
  await button('วนบาร์ 1').click();
  await expect(page.getByText(/วน บาร์ 1/).first()).toBeVisible();
});

test('opening Score after it was drawn in the background and going back Home stays in the app', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab').first()).toBeVisible();
  await page.waitForTimeout(4000); // Studio and Score are drawn out of sight by now
  await page.getByRole('tab').nth(2).click();
  await expect(page).toHaveURL(/\/score$/);
  await page.getByRole('tab').nth(0).click();
  await expect(page).toHaveURL(/:4181\/$/);
  await expect(page.getByRole('tab').first()).toBeVisible();
});

test('the upload panel keeps the file, range and consent when it is closed and through a sign-in', async ({ page }) => {
  await page.goto('/');
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const consent = page.getByRole('checkbox').first();
  const oldDraft = page.getByText('มีร่างที่ทำค้างไว้');

  await button(/อัปโหลด/).first().click();
  const chooser = page.waitForEvent('filechooser');
  await button('เลือกไฟล์เสียงหรือวิดีโอ').click();
  await (await chooser).setFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: wav(5) });
  await consent.click(); // ticked while the file may still be loading
  await expect(page.getByText('0:00–0:05 · 5 วินาที')).toBeVisible();
  await expect(consent).toBeChecked();
  await expect(oldDraft).toHaveCount(0);
  await button('เลื่อนจบเร็วขึ้น 1 วินาที').click();

  const kept = async () => {
    await expect(page.getByText('take.wav').first()).toBeVisible();
    await expect(page.getByText('0:00–0:04 · 4 วินาที')).toBeVisible();
    await expect(oldDraft).toBeVisible();
    await expect(button('เข้าสู่ระบบก่อนถอดโน้ต')).toBeEnabled();
  };
  await page.goBack();
  await button(/อัปโหลด/).first().click();
  await kept();
  await button('เข้าสู่ระบบก่อนถอดโน้ต').click();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.reload();
  await button('กลับ').click();
  await expect(page).toHaveURL(/\/new/);
  await kept();
});

test('a new song starts blank on Score, keeps an edit made right before a reload, and opens there again from Home', async ({ page }) => {
  await page.goto('/');
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const notes = page.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });
  await button('โปรเจกต์ใหม่').click();
  await expect(page).toHaveURL(/\/score$/);
  await expect(button('ลบตัวท้าย')).toBeVisible();
  await expect(notes).toHaveCount(0);
  await page.keyboard.press('a');
  await expect(notes).toHaveCount(1);
  await page.reload();
  await expect(notes).toHaveCount(1);

  await page.getByRole('tab', { name: 'หน้าหลัก', exact: true }).click();
  await button('เปิดใช้งาน โปรเจกต์ใหม่').click();
  await expect(page).toHaveURL(/\/score$/);

  // Space picks a focused choice, as the web standard says, and does not start playback.
  const practice = page.getByRole('radio', { name: 'โหมดฝึก' });
  await practice.focus();
  await page.keyboard.press('Space');
  await expect(practice).toBeChecked();
  await expect(button('เล่น')).toBeVisible();
});

test('two open tabs show each other\'s edits and never save over them', async ({ page, context }) => {
  const other = await context.newPage();
  const notes = (tab: typeof page) => tab.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });
  const deleteLast = (tab: typeof page) => tab.getByRole('button', { name: 'ลบตัวท้าย', exact: true }).click();
  for (const tab of [page, other]) {
    await tab.goto('/score');
    await expect(notes(tab).first()).toBeVisible();
  }
  const count = await notes(page).count();

  await deleteLast(page);
  await expect(notes(other)).toHaveCount(count - 1);
  await deleteLast(other);
  await expect(notes(page)).toHaveCount(count - 2);
  for (const tab of [page, other]) {
    await tab.reload();
    await expect(notes(tab)).toHaveCount(count - 2);
  }
});
