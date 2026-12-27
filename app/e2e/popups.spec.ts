/// <reference types="node" />
import { expect, test, type Page } from '@playwright/test';

test.skip(process.platform !== 'win32', 'visual baselines are captured on Windows');
test.use({ reducedMotion: 'reduce' });

async function openJob(page: Page, status: 'running' | 'done' | 'error' | 'expired') {
  await page.addInitScript(() => {
    const serverBase = 'http://127.0.0.1:4321';
    const activeJob = {
      jobId: 'q', sectionId: 's', projectId: 'p', apiBase: serverBase,
      instrument: 'phin', lai: 'yai', separation: 'on', tuning: 'standard',
    };
    const workspace = {
      activeJob,
      sections: { s: { id: 's', name: 'Test', projectId: 'p', notes: [], origNotes: [], pinned: activeJob } },
      projects: { p: { id: 'p', name: 'Test', instrument: 'phin', sectionIds: ['s'] } },
    };
    localStorage.setItem('melodify.session.hint', '1');
    localStorage.setItem('melodify-state-v1', JSON.stringify({
      projects: {}, sections: {}, serverBase, workspaces: { [`account:${serverBase}:test@example.org`]: workspace },
    }));
    localStorage.setItem('melodify.v13.workspace.v1', JSON.stringify({ prefs: { lang: 'en' } }));
  });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (status === 'expired' && path === '/api/queue/jobs/q') return route.fulfill({ status: 401 });
    const json = path === '/api/auth/me' ? { email: 'test@example.org', session_id: 'fixture' }
      : path === '/api/queue/jobs/q' ? {
        status, step: 'check', step_th: 'check', eta_s: 3,
        error: status === 'error' ? 'HTTP 413' : undefined,
        result: status === 'done' ? { job_id: 1, sha: 'x', suggested_phin_lai: 'noi', result: { events: [] } } : undefined,
      } : { status: 'ok', projects: [] };
    return route.fulfill({ json });
  });
  await page.goto('/processing?sectionId=s');
}

async function checkPanel(page: Page, name: string, id: string, shot: string) {
  const dialog = page.getByRole('dialog', { name, exact: true });
  await expect(dialog).toBeVisible();
  const panel = dialog.getByTestId(id);
  await expect(panel).toBeInViewport({ ratio: 1 });
  // Hit-test the panel edges too, since a fixed header can obscure an in-viewport dialog.
  expect(await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.top + 3, r.bottom - 3].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  })).toBe(true);
  await expect(panel).toHaveScreenshot(shot + '.png', { maxDiffPixelRatio: 0.02, animations: 'disabled', caret: 'hide' });
}

test('processing progress', async ({ page }) => {
  await openJob(page, 'running');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20');
  const track = page.getByTestId('progress-track');
  await expect(track.locator(':scope > *')).toHaveCount(1);
  expect(await track.evaluate((el) => el.children[0].getBoundingClientRect().width / el.getBoundingClientRect().width)).toBeCloseTo(0.2);
  await expect(page.getByText(/About 3 seconds/)).toBeVisible();
  await checkPanel(page, 'Upload / Link', 'route-panel', 'progress');
});

test('processing success prompts for tuning before opening the score', async ({ page }) => {
  await openJob(page, 'done');
  const completed = page.getByTestId('route-panel');
  await expect(completed).toContainText('Transcription complete');
  await expect(completed.getByRole('progressbar', { includeHidden: true })).toHaveAttribute('aria-valuenow', '100');
  await checkPanel(page, 'Choose whether to change the phin tuning', 'tuning-panel', 'success');
  await page.getByRole('button', { name: 'Keep current tuning' }).click();
  await expect(page).toHaveURL(/\/score/);
});

test('processing error', async ({ page }) => {
  await openJob(page, 'error');
  await expect(page.getByText(/File is too large/)).toBeVisible();
  await checkPanel(page, 'Upload / Link', 'route-panel', 'error');
  const account = page.getByRole('button', { name: 'Go to account' });
  await account.click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test('expired session offers sign-in without losing the job', async ({ page }) => {
  await openJob(page, 'expired');
  const dialog = page.getByRole('dialog', { name: 'Upload / Link' });
  await expect(dialog.getByText('Sign in again under Account.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Sign In' })).toBeInViewport({ ratio: 1 });
});

test('confirm project deletion', async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /^ลบ / }).first();
  await trigger.click();
  await checkPanel(page, 'ลบโปรเจกต์นี้?', 'delete-panel', 'confirm');
  await page.keyboard.press('?');
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('signing in from the upload window shows the sign-in page, then returns to the same clip', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('melodify.v13.workspace.v1', JSON.stringify({ prefs: { lang: 'en' } })));
  await page.route('**/api/**', (route) => route.fulfill({ json: route.request().url().endsWith('/api/auth/session')
    ? { email: 'test@example.org', session_id: 'fixture' } : { status: 'ok', projects: [] } }));
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    let answer; window.google = { accounts: { id: { initialize: (o) => { answer = o.callback; }, renderButton: (host) => {
      const b = document.createElement('button'); b.textContent = 'Google stand-in'; b.onclick = () => answer({ credential: 'x' }); host.append(b); } } } };` }));
  await page.goto('/new');
  const seconds = 3, rate = 8000, wav = Buffer.alloc(44 + seconds * rate, 128);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + seconds * rate, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(seconds * rate, 40);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose an audio or video file' }).click()]);
  await chooser.setFiles({ name: 'clip.wav', mimeType: 'audio/wav', buffer: wav });
  // The page still moves while the clip loads, so a single click can miss the box.
  await expect(() => page.getByRole('checkbox').first().check({ timeout: 1000 })).toPass();
  await page.getByRole('button', { name: 'Sign in to transcribe' }).click();
  const heading = page.getByRole('heading', { name: 'Sign in to Melodify' });
  await expect(heading).toBeVisible();
  // "Visible" is not enough: the upload window once covered this page while the address had already changed.
  await expect.poll(() => heading.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })).toBe(true);
  await page.getByRole('button', { name: 'Google stand-in' }).click();
  const upload = page.getByRole('dialog', { name: 'Upload / Link' });
  await expect(upload.getByText('clip.wav').first()).toBeVisible();
  await expect(upload.getByRole('button', { name: 'Transcribe notes' })).toBeEnabled();
});
