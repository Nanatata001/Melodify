import { expect, test, type Page } from '@playwright/test';

const ROUTES = ['/', '/studio', '/score', '/publish', '/account', '/new'];
const INTERACTIVE = '[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],button,a[href],input,select';
const REPEATED = (n: string) => n.startsWith('ลบ ') || n.includes('· เฟรต');

type Item = { name: string; role: string; w: number; h: number; ancW: number; ancH: number };

async function scan(page: Page): Promise<Item[]> {
  return page.evaluate((sel) => {
    const vis = (el: Element) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && !el.closest('[aria-hidden="true"]');
    };
    const nameOf = (el: Element) =>
      (el.getAttribute('aria-label') ||
        el.getAttribute('aria-labelledby')?.split(' ').map((i) => document.getElementById(i)?.textContent ?? '').join(' ') ||
        (el as HTMLElement).innerText || el.textContent || el.getAttribute('title') || '').trim();
    return [...document.querySelectorAll(sel)].filter(vis).map((el) => {
      const r = el.getBoundingClientRect();
      let aw = r.width, ah = r.height;
      // a clickable ancestor at least as large counts as the real target
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (p.matches(sel) || getComputedStyle(p).cursor === 'pointer') {
          const pr = p.getBoundingClientRect();
          aw = Math.max(aw, pr.width); ah = Math.max(ah, pr.height);
        }
      }
      const role = el.getAttribute('role') || el.tagName.toLowerCase();
      return { name: nameOf(el), role, w: r.width, h: r.height, ancW: aw, ancH: ah };
    });
  }, INTERACTIVE);
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }));
  await page.route('**/api/health', (route) => route.fulfill({ json: { status: 'ok', youtube_import_enabled: false } }));
});

for (const route of ROUTES) {
  test(`a11y ${route}`, async ({ page }, info) => {
    await page.goto(route);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('tablist').first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'th');
    await expect(page.locator('[role=radio]:visible:not([aria-checked]), [role=switch]:visible:not([aria-checked]), [role=slider]:visible:not([aria-valuenow])')).toHaveCount(0);
    if (route === '/studio' && info.project.name === 'desktop-1440x900') {
      const map = page.getByRole('slider', { name: 'ภาพรวมเพลง' });
      await map.press('ArrowRight');
      await expect(map).toHaveAttribute('aria-valuenow', '2');
      await map.press('Home');
      await expect(map).toHaveAttribute('aria-valuenow', '0');
    }
    if (route === '/account') {
      const toggles = page.getByRole('switch');
      await expect(toggles).toHaveCount(2);
      const tips = toggles.first();
      const before = await tips.getAttribute('aria-checked');
      await tips.press('Enter');
      await expect(tips).toHaveAttribute('aria-checked', String(before !== 'true'));
      await expect(page.locator('[aria-hidden=true] input').filter({ visible: true })).toHaveCount(0);
    }
    const items = await scan(page);
    expect(items.length, 'screen has interactive elements').toBeGreaterThan(0);

    const unnamed = items.filter((i) => !i.name);
    expect.soft(unnamed, `unnamed interactive elements on ${route}`).toEqual([]);

    const buttons = items.filter((i) => i.role === 'button' && i.name && !REPEATED(i.name)).map((i) => i.name);
    const dupes = [...new Set(buttons.filter((n, idx) => buttons.indexOf(n) !== idx))];
    expect.soft(dupes, `duplicate button names on ${route}`).toEqual([]);

    if ((page.viewportSize()?.width ?? 1e4) < 600) {
      // TAB-staff notes sit at engraving density; the note list offers the same action at full size.
      const small = items.filter((i) => !i.name.includes('· เฟรต')).filter((i) => Math.max(i.w, i.ancW) < 44 || Math.max(i.h, i.ancH) < 44);
      const fail = small.filter((i) => Math.max(i.w, i.ancW) < 36 || Math.max(i.h, i.ancH) < 36);
      for (const i of small.filter((x) => !fail.includes(x)))
        info.annotations.push({ type: 'warning', description: `${route} "${i.name}" ${Math.round(i.w)}x${Math.round(i.h)} (<44, may rely on hitSlop)` });
      expect.soft(fail.map((i) => `${i.name} ${Math.round(i.w)}x${Math.round(i.h)}`), `touch targets < 36px on ${route}`).toEqual([]);
    }

    // axe: @axe-core/playwright is not installed in app/ or web/, so it is skipped (no new deps).
  });
}
