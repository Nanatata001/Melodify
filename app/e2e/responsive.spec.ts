/**
 * Responsive acceptance checks (plan §5). Runs once per viewport project in playwright.config.ts.
 * Measures the rendered DOM, so it catches overflow that `overflow:hidden` would mask.
 */
import { expect, test, type Page } from '@playwright/test';

const TOUCH = 44;
const MIN_NOTE_W = 32;
const SCORE_MIN_HEIGHT_RATIO = 0.45;
const COMPACT_MAX = 599;
const EXPANDED_MIN = 1024;

/** Score notes and empty add-note slots: allowed down to MIN_NOTE_W wide (density), checked separately. */
const NOTE_LABEL = /ห้อง \d+ จังหวะ \d+/;

const INTERACTIVE = 'button, [role="button"], [role="tab"], [role="link"], a[href], input, textarea, select';

type Box = { label: string; left: number; right: number; top: number; bottom: number; width: number; height: number };

async function interactiveBoxes(page: Page): Promise<Box[]> {
  return page.evaluate((selector) => {
    const scrollsX = (el: Element): boolean => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true;
      }
      return false;
    };
    return Array.from(document.querySelectorAll(selector))
      .filter((el) => {
        if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'checkbox') return false;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !scrollsX(el);
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        const label = el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 40) || el.tagName;
        return { label, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      });
  }, INTERACTIVE);
}

async function expectNothingOffscreenX(page: Page) {
  const width = page.viewportSize()!.width;
  const off = (await interactiveBoxes(page)).filter((b) => b.left < -1 || b.right > width + 1);
  expect.soft(off.map((b) => `${b.label} [${Math.round(b.left)}..${Math.round(b.right)}]`), 'controls cut off horizontally').toEqual([]);
}

async function expectTouchTargets(page: Page) {
  if (page.viewportSize()!.width > COMPACT_MAX) return;
  const { height } = page.viewportSize()!;
  const boxes = (await interactiveBoxes(page)).filter((b) => b.bottom > 0 && b.top < height);
  const small = boxes.filter((b) => !NOTE_LABEL.test(b.label) && (b.width < TOUCH - 0.5 || b.height < TOUCH - 0.5));
  expect.soft(small.map((b) => `${b.label} ${Math.round(b.width)}×${Math.round(b.height)}`), 'touch targets under 44px').toEqual([]);
  const notes = boxes.filter((b) => NOTE_LABEL.test(b.label) && b.width < MIN_NOTE_W - 0.5);
  expect.soft(notes.map((b) => `${b.label} ${Math.round(b.width)}px`), `notes narrower than ${MIN_NOTE_W}px`).toEqual([]);
}

async function scoreAreaRatio(page: Page): Promise<number> {
  const scroll = page.getByTestId('score-scroll');
  await expect(scroll).toBeVisible();
  const box = (await scroll.boundingBox())!;
  const footer = await page.getByTestId('score-footer').boundingBox();
  const visibleBottom = footer ? Math.min(box.y + box.height, footer.y) : box.y + box.height;
  return Math.max(0, visibleBottom - box.y) / page.viewportSize()!.height;
}

/** Scrolls the element that actually scrolls inside `score-scroll` (RN web nests it). Returns the new scrollTop. */
async function scrollScore(page: Page, to: 'top' | 'bottom'): Promise<number> {
  return page.getByTestId('score-scroll').evaluate((root, where) => {
    const all = [root, ...Array.from(root.querySelectorAll('*'))];
    const el = all.find((e) => {
      const oy = getComputedStyle(e).overflowY;
      return (oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 1;
    });
    if (!el) return 0;
    el.scrollTop = where === 'bottom' ? el.scrollHeight : 0;
    return el.scrollTop;
  }, to);
}

async function openSamplePractice(page: Page) {
  await page.goto('/');
  await page.getByText('ชุมชน', { exact: true }).first().click();
  await page.getByRole('button', { name: 'ฝึกอินโทร' }).click();
  await expect(page.getByRole('heading', { name: 'อินโทร' })).toBeVisible();
  const practiceTab = page.getByRole('tab', { name: 'ฝึก' });
  if (await practiceTab.isVisible()) await practiceTab.click();
  await expect(page.getByRole('button', { name: /ช่วงถัดไป/ }).first()).toBeVisible();
}

/** Editor is open when the docked panel shows a note, or (narrow) when the footer no longer shows the play button. */
async function editorOpen(page: Page): Promise<boolean> {
  const panel = page.getByTestId('edit-panel');
  if (await panel.isVisible()) return !(await panel.getByText('ยังไม่ได้เลือกโน้ต').isVisible());
  return !(await page.getByTestId('score-footer').getByRole('button', { name: 'เล่น' }).isVisible());
}

async function openComposeEditor(page: Page, extraBars = 0) {
  await page.goto('/');
  await page.getByRole('button', { name: 'เขียนโน้ตเอง' }).click();
  await expect(page.getByTestId('score-scroll')).toBeVisible();
  for (let i = 0; i < extraBars; i += 1) await page.getByRole('button', { name: 'เพิ่มห้อง' }).click();
  await page.getByRole('button', { name: 'เพิ่มโน้ตที่ห้อง 1 จังหวะ 1' }).click();
  const added = page.getByRole('button', { name: /, ห้อง 1 จังหวะ 1$/ }).first();
  await expect(added).toBeVisible();
  if (!(await editorOpen(page))) await added.click();
  await expect.poll(() => editorOpen(page), { message: 'note editor opens for the selected note' }).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/community/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
});

test('home: no control cut off, phone targets ≥44px', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'ถอดลายใหม่' })).toBeVisible();
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);
});

test('community: no control cut off, phone targets ≥44px', async ({ page }) => {
  await page.goto('/');
  await page.getByText('ชุมชน', { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'คลังชุมชน' })).toBeVisible();
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);
});

test('practice: score keeps ≥45% of the height, controls fit', async ({ page }) => {
  await openSamplePractice(page);
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);
  expect.soft(await scoreAreaRatio(page), 'score area with practice controls').toBeGreaterThanOrEqual(SCORE_MIN_HEIGHT_RATIO);

  const more = page.getByRole('button', { name: 'เพิ่มเติม' });
  if (await more.isVisible()) await more.click();
  const fine = page.getByRole('button', { name: 'ปรับช่วงวน' });
  if (await fine.isVisible()) await fine.click();
  await expectNothingOffscreenX(page);
  expect.soft(await scoreAreaRatio(page), 'score area with fine loop controls open').toBeGreaterThanOrEqual(SCORE_MIN_HEIGHT_RATIO);
});

test('edit: editor leaves ≥45% for the score and the selected note stays visible', async ({ page }) => {
  await openComposeEditor(page);
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);
  expect.soft(await scoreAreaRatio(page), 'score area with the note editor open').toBeGreaterThanOrEqual(SCORE_MIN_HEIGHT_RATIO);
  await expect.soft(page.getByRole('button', { name: /, ห้อง 1 จังหวะ 1$/ }).first(), 'selected note visible').toBeInViewport();
});

test('edit on wide screens: side panel stays on screen after scrolling, 4 bars per row at 1440', async ({ page }) => {
  test.skip(page.viewportSize()!.width < EXPANDED_MIN, 'side panel is for expanded windows');
  await openComposeEditor(page, 12);
  const scrolled = await scrollScore(page, 'bottom');
  expect(scrolled, 'page really scrolled (test precondition)').toBeGreaterThan(0);
  await expect.soft(page.getByTestId('edit-panel'), 'editor panel visible after scrolling to the last bar').toBeInViewport();

  if (page.viewportSize()!.width >= 1440) {
    await scrollScore(page, 'top');
    const tops = await Promise.all([1, 2, 3, 4].map(async (n) =>
      (await page.getByRole('button', { name: `เพิ่มโน้ตที่ห้อง ${n} จังหวะ 2` }).boundingBox())!.y));
    expect.soft(new Set(tops.map((y) => Math.round(y))).size, 'bars 1-4 on one row').toBe(1);
  }
});

test('new: no control cut off, phone targets ≥44px, YouTube inline recovery', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'ถอดลายใหม่' }).click();
  await expect(page.getByRole('button', { name: /ถอดโน้ต/ })).toBeVisible();
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);

  await page.getByRole('tab', { name: 'YouTube' }).click();
  await expect(page.getByText('นำเข้าจาก YouTube', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /เลือกไฟล์/ }).first()).toBeVisible();
  await expectNothingOffscreenX(page);
});

test('projects & account: 3-tier nav, filters, and privacy modal', async ({ page }) => {
  const width = page.viewportSize()!.width;
  await page.goto('/');
  await page.getByText('โปรเจกต์', { exact: true }).first().click();
  await expect(page.getByText('โปรเจกต์ของฉัน')).toBeVisible();
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);

  if (width >= 600 && width < EXPANDED_MIN) {
    const railTab = page.getByRole('tab', { name: 'โปรเจกต์' });
    await expect(railTab).toBeVisible();
    const box = (await railTab.boundingBox())!;
    expect.soft(box.width, 'icon rail item width <= 80').toBeLessThanOrEqual(80);
  }

  await page.getByText('การตั้งค่า', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: /นโยบายความเป็นส่วนตัว/ })).toBeVisible();
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);

  await page.getByRole('button', { name: /นโยบายความเป็นส่วนตัว/ }).click();
  await expect(page.getByRole('button', { name: 'ปิด', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'ปิด', exact: true }).click();
});

test('edit on narrow screens: peek/full grip toggles cleanly', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= EXPANDED_MIN, 'peek/full grip is for compact/medium');
  await openComposeEditor(page);
  const expandGrip = page.getByRole('button', { name: 'ขยายตัวแก้โน้ต' });
  await expect(expandGrip).toBeVisible();
  await expandGrip.click();
  const collapseGrip = page.getByRole('button', { name: 'ย่อตัวแก้โน้ต' });
  await expect(collapseGrip).toBeVisible();
  await collapseGrip.click();
  await expect(expandGrip).toBeVisible();
});

test('section scroll: active bar centers cleanly above footer and respects manual scroll', async ({ page }) => {
  test.skip(page.viewportSize()!.width < EXPANDED_MIN, 'desktop multi-bar scroll check');
  await openComposeEditor(page, 16);
  // Segmented tabs (ดู / ฝึก / แก้) must sit horizontally on one row on desktop
  const tabBoxes = await Promise.all(['ดู', 'ฝึก', 'แก้'].map(async (name) =>
    (await page.getByRole('tab', { name }).boundingBox())!));
  expect.soft(new Set(tabBoxes.map((b) => Math.round(b.y))).size, 'mode tabs on one horizontal row').toBe(1);

  // Add a note in bar 12 and switch to view mode, then verify auto-follow centers bar 12 above footer
  await scrollScore(page, 'bottom');
  const addBar12 = page.getByRole('button', { name: 'เพิ่มโน้ตที่ห้อง 12 จังหวะ 1' });
  await addBar12.click();
  await page.getByRole('tab', { name: 'ดู' }).click();
  await scrollScore(page, 'top');

  // Seek to ~60% along the timeline (around bar 12 of 20) and verify bar 12 is centered above score-footer
  const track = page.getByLabel('เลื่อนตำแหน่งเล่น');
  const trackBox = (await track.boundingBox())!;
  await page.mouse.click(trackBox.x + trackBox.width * 0.58, trackBox.y + trackBox.height / 2);
  await page.waitForTimeout(450);
  const noteBar12 = page.getByRole('button', { name: /, ห้อง 12 จังหวะ 1$/ }).first();
  const noteBox = (await noteBar12.boundingBox())!;
  const footerBox = (await page.getByTestId('score-footer').boundingBox())!;
  expect.soft(noteBox.y + noteBox.height, 'highlighted bar 12 sits above score-footer').toBeLessThanOrEqual(footerBox.y);
  expect.soft(noteBox.y, 'highlighted bar 12 sits below top bar').toBeGreaterThanOrEqual(40);

  // Press Play so playhead advances, then manually scroll to bottom and confirm it stays scrolled (not yanked back to 0)
  await page.getByRole('button', { name: 'เล่น' }).click();
  await page.waitForTimeout(300);
  const manualTop = await scrollScore(page, 'bottom');
  expect(manualTop).toBeGreaterThan(100);
  await page.waitForTimeout(700);
  const afterTop = await page.getByTestId('score-scroll').evaluate((root) => {
    const all = [root, ...Array.from(root.querySelectorAll('*'))];
    const el = all.find((e) => {
      const oy = getComputedStyle(e).overflowY;
      return (oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 1;
    });
    return el ? el.scrollTop : 0;
  });
  expect.soft(afterTop, 'manual scroll is not yanked back by auto-follow').toBeGreaterThan(manualTop - 20);
  await page.getByRole('button', { name: 'หยุด' }).click();
});

test('theme: smooth switch between light and dark updates root theme & keeps layout clean', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: /การตั้งค่า/ }).first().click();
  await expect(page.getByText('ธีมหน้าจอ')).toBeVisible();

  await page.getByRole('tab', { name: 'มืด' }).click();
  await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await expect.poll(async () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(15, 16, 26)');
  await expectNothingOffscreenX(page);
  await expectTouchTargets(page);

  await page.getByRole('tab', { name: /หน้าหลัก/ }).first().click();
  await expect(page.getByRole('button', { name: 'ถอดลายใหม่' })).toBeVisible();
  await expectNothingOffscreenX(page);

  await page.getByRole('tab', { name: /การตั้งค่า/ }).first().click();
  await page.getByRole('tab', { name: 'สว่าง' }).click();
  await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
  await expect.poll(async () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(246, 246, 251)');
});
