import { expect, test } from '@playwright/test';

test('two rapid confirmations start only one import', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    Object.assign(window, { mediaPuts: 0 });
    IDBObjectStore.prototype.put = function (...args) {
      (window as unknown as { mediaPuts: number }).mediaPuts++;
      return original.apply(this, args);
    };
  });
  await page.goto('/');
  await page.locator('#btnUploadTop').click();
  await page.locator('#uploadAudioInput').setInputFiles({ name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') });
  await page.locator('#btnConfirmUpload').evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(page.locator('#toastContainer')).toContainText('อ่านไฟล์เสียงนี้ไม่ได้');
  expect(await page.evaluate(() => (window as unknown as { mediaPuts: number }).mediaPuts)).toBe(1);
});

test('reports storage failure and permits retry without adding a layer', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    let fail = true;
    IDBObjectStore.prototype.put = function (...args) {
      if (fail) { fail = false; throw new DOMException('Full', 'QuotaExceededError'); }
      return original.apply(this, args);
    };
  });
  await page.goto('/');
  await page.locator('#btnUploadTop').click();
  await page.locator('#uploadAudioInput').setInputFiles({ name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') });
  await page.locator('#btnConfirmUpload').click();
  await expect(page.locator('#toastContainer')).toContainText('พื้นที่เก็บไฟล์เต็ม');
  await expect(page.locator('#btnConfirmUpload')).toBeEnabled();
  await expect(page.locator('#uploadModal')).toBeVisible();
  await page.locator('#btnConfirmUpload').click();
  await expect(page.locator('#toastContainer')).toContainText('อ่านไฟล์เสียงนี้ไม่ได้');
  await expect(page.locator('#btnConfirmUpload')).toBeEnabled();
});

test('releases upload preview object URLs when selection changes and modal closes', async ({ page }) => {
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    const active = new Set<string>();
    Object.assign(window, { testObjectUrls: active });
    URL.createObjectURL = (blob) => { const url = create(blob); active.add(url); return url; };
    URL.revokeObjectURL = (url) => { active.delete(url); revoke(url); };
  });
  await page.goto('/');
  await page.locator('#btnUploadTop').click();
  const input = page.locator('#uploadAudioInput');
  await input.setInputFiles({ name: 'first.wav', mimeType: 'audio/wav', buffer: Buffer.from('first') });
  await expect(page.locator('#uploadPreviewBox')).toContainText('first.wav');
  await input.setInputFiles({ name: 'second.wav', mimeType: 'audio/wav', buffer: Buffer.from('second') });
  await expect(page.locator('#uploadPreviewBox')).toContainText('second.wav');
  await expect.poll(() => page.evaluate(() => (window as unknown as { testObjectUrls: Set<string> }).testObjectUrls.size)).toBe(1);
  await page.locator('#uploadModal [data-close-modal]').first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { testObjectUrls: Set<string> }).testObjectUrls.size)).toBe(0);
});
