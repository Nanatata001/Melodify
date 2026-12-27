import { expect, test, type Locator } from '@playwright/test';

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
  await expect(button(/^ส่งออกและดาวน์โหลด/)).toBeInViewport({ ratio: 1 }); // the list of formats is taller than the screen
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

  // The focused button goes away with its note; the keyboard goes on from the next one, not from the top of the page.
  await notes.last().focus();
  await page.keyboard.press('Enter');
  await expect(notes).toHaveCount(count + 4);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('button');
});

test('phone: a tapped note opens the edit sheet, with ▶ still at hand; practice loops a tapped bar', async ({ page }) => {
  await page.goto('/score');
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

  await expect(button('เล่น')).toBeVisible();
  await button(/^1\. /).click();
  await expect(button('ปิดแผงแก้โน้ต')).toBeVisible();
  await expect(button('เล่น')).toHaveCount(1);
  await button('ปิดแผงแก้โน้ต').click();
  await expect(button('เล่น')).toBeVisible();

  await page.getByText('โหมดฝึก', { exact: true }).click();
  await expect(page.getByText('แตะเลขบาร์เพื่อวนบาร์นั้น', { exact: false })).toBeVisible();
  await button('วนบาร์ 1').click();
  await expect(page.getByText(/วน บาร์ 1/).first()).toBeVisible();
});

test('phone on its side: one bar above, one line below, and the score has the rest', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto('/score');
  await page.getByText('โหมดฝึก', { exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(4);
  const room = () => page.getByTestId('score-footer').evaluate((footer) =>
    footer.getBoundingClientRect().top - document.querySelector('[role="tablist"]')!.getBoundingClientRect().bottom);
  expect(await room()).toBeGreaterThan(360 * 0.6);
  await page.getByText('โหมดแก้ไขโน้ต', { exact: true }).click();
  await page.getByRole('button', { name: /^1\. / }).click();
  await expect(page.getByRole('button', { name: 'ปิดแผงแก้โน้ต' })).toBeVisible();
  expect(await room()).toBeGreaterThan(360 * 0.6);
});

test('phone: the TAB, wider than the screen, turns its page with the playhead', async ({ page }) => {
  await page.goto('/score');
  await page.getByRole('radio', { name: 'แท็บ', exact: true }).click();
  const start = () => page.locator('#score-tab-at-0').evaluate((bar) => bar.getBoundingClientRect().left);
  expect(await start()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'เล่น', exact: true }).click();
  await expect.poll(start, { timeout: 10_000 }).toBeLessThan(0);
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
  await expect(button(/อัปโหลด/).first()).toBeFocused(); // a keyboard user goes on from where the panel was opened
  await button(/อัปโหลด/).first().click();
  await kept();
  await button('เข้าสู่ระบบก่อนถอดโน้ต').click();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.reload();
  await button('กลับ').click();
  await expect(page).toHaveURL(/\/new/);
  await kept();
});

test('signing in from the upload window goes straight back to the same clip', async ({ page }) => {
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { email: 'test@example.org', session_id: 'fixture' } }));
  await page.route('**/api/projects/**', (route) => route.fulfill({ status: 503 })); // songs in the cloud are not part of this
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    let answer; window.google = { accounts: { id: { initialize: (o) => { answer = o.callback; }, renderButton: (host) => {
      const b = document.createElement('button'); b.textContent = 'Google stand-in'; b.onclick = () => answer({ credential: 'x' }); host.append(b); } } } };` }));
  await page.goto('/new');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'เลือกไฟล์เสียงหรือวิดีโอ' }).click();
  await (await chooser).setFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: wav(5) });
  await page.getByRole('checkbox').first().click();
  await expect(page.getByText('0:00–0:05 · 5 วินาที')).toBeVisible();
  await page.getByRole('button', { name: 'เข้าสู่ระบบก่อนถอดโน้ต' }).click();
  await page.getByRole('button', { name: 'Google stand-in' }).click();
  await expect(page).toHaveURL(/\/new/);
  await expect(page.getByText('take.wav').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'ถอดโน้ต', exact: true })).toBeEnabled();
});

test('dropped files: a broken one is named, the others still come in, and sound alone opens no video', async ({ page }) => {
  const drop = async (target: Locator, ...files: { name: string; type: string; data: Buffer }[]) => {
    const dataTransfer = await page.evaluateHandle((list) => {
      const transfer = new DataTransfer();
      for (const f of list) transfer.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      return transfer;
    }, files.map((f) => ({ ...f, data: f.data.toString('base64') })));
    await target.dispatchEvent('drop', { dataTransfer });
  };
  await page.goto('/studio');
  const panel = page.getByRole('heading', { name: 'ไฟล์', exact: true });
  await drop(panel, { name: 'voice.webm', type: 'video/webm', data: wav() });
  // dropped while the first is still being read
  await drop(panel, { name: 'broken.mp3', type: 'audio/mpeg', data: Buffer.from('not a sound') }, { name: 'phin.wav', type: 'audio/wav', data: wav() });
  await expect(page.getByText(/^broken\.mp3: ไฟล์อาจเสีย/)).toBeVisible();
  for (const name of ['voice.webm', 'phin.wav']) await expect(page.getByRole('button', { name: `วางลงแทร็กที่เลือก ตรงหัวเล่น · ${name}` })).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);

  await page.goto('/new');
  await drop(page.getByRole('button', { name: 'เลือกไฟล์เสียงหรือวิดีโอ' }), { name: 'take.wav', type: 'audio/wav', data: wav(5) });
  await expect(page.getByText('0:00–0:05 · 5 วินาที')).toBeVisible();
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

test('a revoked share says it is unavailable even if the legacy service requires sign-in', async ({ page }) => {
  await page.route('**/api/shared-links/**', (route) => route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/share/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto('/s/' + 'a'.repeat(43));
  await expect(page.getByText('\u0e25\u0e34\u0e07\u0e01\u0e4c\u0e2b\u0e21\u0e14\u0e2d\u0e32\u0e22\u0e38\u0e2b\u0e23\u0e37\u0e2d\u0e16\u0e39\u0e01\u0e22\u0e01\u0e40\u0e25\u0e34\u0e01')).toBeVisible();
});

test('a shared score opens on the score page to practise, stays after a reload and is copied only once', async ({ page }) => {
  await page.route('**/api/shared-links/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route('**/api/share/**', (route) => route.fulfill({ json: { version: 'v13', snapshot: {
    title: 'เต้ยโขงของครู', bpm: 100, instrument: 'phin', tuning: 'Am', strings: 3, musicalKey: 'phin_pentatonic', capo: 0,
    compositionItems: [64, 67, 69].map((midi, i) => ({ id: `n${i}`, type: 'note', midi, dur: 1, startMs: i * 600, endMs: (i + 1) * 600 })),
  } } }));
  const notes = page.getByRole('button', { name: /^ลบ .+ \([A-G]#?\d\)$/ });
  const open = async () => {
    await page.goto('/s/' + 'a'.repeat(43));
    await page.getByRole('button', { name: 'ฟังและซ้อมเพลงนี้' }).click();
    await expect(page).toHaveURL(/\/score$/);
    await expect(page.getByRole('radio', { name: 'โหมดฝึก' })).toBeChecked();
    await page.waitForTimeout(1000); // the tabs have loaded the saved songs by now
    await page.getByRole('radio', { name: 'โหมดแก้ไขโน้ต' }).click();
    await expect(notes).toHaveCount(3);
  };
  // Someone who already has work of their own here: the score page loads that when it opens.
  await page.goto('/score');
  await page.getByRole('button', { name: 'ลบตัวท้าย', exact: true }).click();
  await page.waitForTimeout(1000);
  await open();
  await page.reload();
  await expect(notes).toHaveCount(3);
  await open();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'ลบ เต้ยโขงของครู' })).toHaveCount(1);
});
