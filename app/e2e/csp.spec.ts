/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

import { wav } from './wav';

/** The live site blocks what `public/_headers` does not allow, so exports and effects must work under that exact policy. */
const ORIGIN = 'http://localhost:4198';
const POLICY = /^ {2}Content-Security-Policy: (.+)$/m.exec(readFileSync('public/_headers', 'utf8'))![1];

test.skip(!existsSync('dist/index.html'), 'needs `npm run export:web`');

test('every export and the worker effects run under the live content security policy', async ({ page }) => {
  const blocked: string[] = [];
  page.context().on('console', (message) => { if (/content security policy/i.test(message.text())) blocked.push(message.text()); });
  await page.context().route((url) => url.hostname !== 'localhost' && url.protocol.startsWith('http'), (route) => route.abort());
  await page.route(`${ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    const path = `dist${/\.\w+$/.test(pathname) ? decodeURIComponent(pathname) : '/index.html'}`;
    return route.fulfill({ path, headers: { 'Content-Security-Policy': POLICY } });
  });
  await page.addInitScript(() => {
    window.print = () => undefined;
    if (!localStorage.getItem('melodify.v13.workspace.v1')) {
      localStorage.setItem('melodify.v13.workspace.v1', JSON.stringify({ prefs: { coachDismissed: true, lang: 'en' } }));
    }
  });
  await page.goto(`${ORIGIN}/publish`);
  const button = (name: string | RegExp) => page.getByRole('button', { name });

  const formats = page.getByRole('radiogroup').first().getByRole('radio');
  await expect(formats).toHaveCount(10);
  for (let i = 0; i < 10; i++) {
    await formats.nth(i).click();
    const saved = page.waitForEvent('download', { timeout: 45_000 });
    await button(/^Export/).last().click();
    expect((await saved).suggestedFilename(), `format ${i}`).toMatch(/\.\w+$/);
    await expect(formats.nth(i)).toBeEnabled();
  }

  await page.getByRole('tab').nth(1).click();
  await button('Import file').click();
  const chooser = page.waitForEvent('filechooser');
  await button('Choose an audio or video file').click();
  await (await chooser).setFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: wav() });
  await button('Place on the selected track at the playhead · tone.wav').click();
  await button(/tools/i).first().click();
  await button('Noise Red.').click();
  await button('Apply · Noise Red.').click();
  await expect(page.getByText('Applied audio effect')).toBeVisible();

  expect(blocked).toEqual([]);
});
