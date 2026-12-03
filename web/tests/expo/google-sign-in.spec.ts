import { expect, test } from '@playwright/test';

test('Expo uses the identity verified by the worker and clears it on sign-out', async ({ page }) => {
  let calls = 0;
  const profile = { email: 'judge@example.org', session_id: 'fixture-session', name: 'Melodify Judge',
    picture: 'https://lh3.googleusercontent.com/test-picture' };
  await page.setViewportSize({ width: 820, height: 1000 });
  await page.route(profile.picture, (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="18" /></svg>',
  }));
  await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `let callback;
      window.google = { accounts: { id: {
        initialize(options) { callback = options.callback; },
        renderButton(host) {
          const button = document.createElement('button');
          button.textContent = 'Google fixture';
          button.onclick = () => callback({ credential: 'fixture-token' });
          host.append(button);
        }
      } } };`,
  }));
  const cors = {
    'Access-Control-Allow-Origin': new URL(test.info().project.use.baseURL!).origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Melodify-Session',
  };
  let ended = false;
  await page.route('https://api.melodify.test/api/auth/me', (route) => route.fulfill(
    calls === 2 && !ended ? { headers: cors, json: profile } : { status: 401, headers: cors },
  ));
  await page.route('https://api.melodify.test/api/auth/session', async (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (method === 'DELETE') {
      expect(route.request().headers()['x-melodify-session']).toBe('fixture-session');
      ended = true;
      return route.fulfill({ status: 204, headers: cors });
    }
    expect(route.request().postDataJSON()).toEqual({ credential: 'fixture-token', remember: calls === 1 });
    calls += 1;
    return route.fulfill(calls === 1
      ? { status: 401, headers: cors, json: { detail: 'บัญชีนี้ใช้เข้าสู่ระบบไม่ได้' } }
      : { headers: cors, json: profile });
  });
  await page.goto('/account');
  await expect(page.getByRole('tab', { name: 'การตั้งค่า' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await page.getByRole('button', { name: 'Google fixture' }).click();
  await expect(page.getByText('บัญชีนี้ใช้เข้าสู่ระบบไม่ได้')).toBeVisible();
  await page.getByRole('switch', { name: 'จำการเข้าสู่ระบบ 30 วันบนเครื่องนี้' }).click();
  await page.getByRole('button', { name: 'Google fixture' }).click();
  await expect(page.getByText('judge@example.org', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'กลับ', exact: true }).click();
  const account = page.getByRole('button', { name: 'จัดการบัญชี Melodify Judge' });
  await expect(account.locator('img')).toHaveAttribute('src', profile.picture);
  await page.reload();
  await expect(account).toBeVisible();
  await account.click();
  await page.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click();
  await expect(page.getByText('judge@example.org', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Google fixture' })).toBeVisible();
  expect(ended).toBe(true);
});

test('phone users can open sign-in from Settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByText('การตั้งค่า', { exact: true }).click();
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบ Melodify' })).toBeVisible();
});
