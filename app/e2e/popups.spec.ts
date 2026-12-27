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
        result: status === 'done' ? { job_id: 1, sha: 'x', suggested_phin_lai: 'noi', result: { events: [{ start_ms: 0, end_ms: 500, midi_pitch: 62, confidence: 0.9 }] } } : undefined,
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
  // The one-second clock drives the elapsed time and the bar's creep: stop it so the picture never changes.
  await page.addInitScript(() => {
    const every = window.setInterval.bind(window);
    window.setInterval = ((run: () => void, ms?: number) => (ms === 1000 ? 0 : every(run, ms))) as typeof window.setInterval;
  });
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
