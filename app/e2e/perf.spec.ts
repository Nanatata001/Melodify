import { expect, test, type Page } from '@playwright/test';

/**
 * Smoothness on a large made-up project with a 4x slower CPU. Numbers depend on the machine: the limits below
 * only catch a big regression, so compare the printed values before and after a change, with nothing else running.
 */
const DIST = process.env.PERF_DIST ?? 'dist';
const BPM = 108;
const NOTE_MS = 60000 / BPM / 2;

function project(notes: number) {
  return {
    id: 'perf', title: 'Perf', composer: '', lyrics: '', bpm: BPM, musicalKey: 'phin_pentatonic', instrument: 'phin', lai: 'yai',
    tuning: 'yai', strings: 3, refVideo: null, videoHidden: false, updatedAt: Date.now(),
    layers: Array.from({ length: 4 }, (_, l) => ({
      id: `l${l}`, name: `Track ${l + 1}`, color: '#d4a857', instrument: 'phin', volume: 1, muted: false, solo: false,
      channelMode: 'stereo', waveMode: 'wave', missingMedia: false,
      clips: Array.from({ length: 3 }, (_, c) => ({
        id: `c${l}${c}`, name: `Clip ${c + 1}`, uri: null, startSec: c * 40, duration: 38, trimStart: 0,
        peaks: Array.from({ length: 400 }, (_, i) => Math.abs(Math.sin(i * 0.37 + l))),
      })),
    })),
    compositionItems: Array.from({ length: notes }, (_, i) => ({
      id: `n${i}`, type: 'note', midi: 64 + [0, 3, 5, 7][i % 4], dur: 0.5, stringIdx: 0, fret: [0, 3, 5, 7][i % 4],
      startMs: i * NOTE_MS, endMs: (i + 1) * NOTE_MS,
    })),
    cloudProjectId: null, lastJobId: null, sourceAudioUri: null, separatedAudioUri: null,
  };
}

async function open(page: Page, notes: number) {
  await page.route('http://localhost:4199/**', (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({ path: `${DIST}${/\.\w+$/.test(pathname) ? decodeURIComponent(pathname) : '/index.html'}` });
  });
  await page.route((url) => url.port !== '4199', (route) => route.abort());
  await page.addInitScript((saved) => {
    if (!localStorage.getItem('melodify.v13.workspace.v1')) localStorage.setItem('melodify.v13.workspace.v1', saved);
  }, JSON.stringify({ projects: [project(notes)], activeProjectId: 'perf', prefs: { coachDismissed: true, lang: 'en' } }));
  await page.goto('/');
  await expect(page.getByRole('tab').first()).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

const tab = (page: Page, i: number) => page.getByRole('tab').nth(i);

/** Average frames a second over `ms`. */
const fps = (page: Page, ms = 2500) => page.evaluate((span) => new Promise<number>((done) => {
  const start = performance.now();
  let frames = 0;
  const tick = () => {
    frames++;
    const passed = performance.now() - start;
    if (passed < span) requestAnimationFrame(tick);
    else done(Math.round((frames / passed) * 1000));
  };
  requestAnimationFrame(tick);
}), ms);

/** ms from the event until the frame after its work has painted. */
const paintAfter = (page: Page, selector: string, action: 'click' | 'type') => page.locator(selector).first().evaluate((el, kind) => new Promise<number>((done) => {
  const start = performance.now();
  if (kind === 'click') (el as HTMLElement).click();
  else {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, `${input.value}x`);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  requestAnimationFrame(() => setTimeout(() => done(Math.round(performance.now() - start)), 0));
}), action);

for (const view of ['staff', 'tab', 'thai'] as const) {
  test(`score playback: ${view}`, async ({ page }) => {
    await open(page, 500);
    await tab(page, 2).click();
    const label = { staff: /^Staff|5-line/i, tab: /^TAB/i, thai: /^Thai/i }[view];
    await page.getByRole('radio', { name: label }).first().click();
    await page.waitForTimeout(800);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur()); // a focused button keeps Space for itself
    await page.keyboard.press('Space');
    const stop = page.getByRole('button', { name: 'Stop All' });
    await expect(stop).toBeVisible();
    const playing = await fps(page, 5000); // React forces a held-back draw through after 5 s: keep that inside the window
    await tab(page, 0).click();
    await page.waitForTimeout(800);
    const hidden = await fps(page);
    await expect(stop).toBeVisible(); // it played all along
    console.log(`score ${view}: ${playing} fps; Home while it plays: ${hidden} fps`);
    expect(playing).toBeGreaterThan(20);
    expect(hidden).toBeGreaterThan(30);
  });
}

test('studio edits, title typing and tab return', async ({ page }) => {
  await open(page, 500);
  for (const i of [1, 2, 3, 2]) { await tab(page, i).click(); await page.waitForTimeout(1500); }
  const typing: number[] = [];
  for (let i = 0; i < 3; i++) { typing.push(await paintAfter(page, '#score-meta input', 'type')); await page.waitForTimeout(500); }
  await tab(page, 1).click();
  await page.waitForTimeout(1500);
  const mute: number[] = [];
  for (let i = 0; i < 3; i++) { mute.push(await paintAfter(page, '[aria-label^="Mute"]', 'click')); await page.waitForTimeout(500); }
  const back: number[] = [];
  for (let i = 0; i < 3; i++) {
    await tab(page, 0).click();
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const w = window as unknown as { busy: number; watch?: PerformanceObserver };
      w.busy = 0;
      w.watch?.disconnect(); // or every earlier round would count the same task again
      w.watch = new PerformanceObserver((list) => { for (const e of list.getEntries()) w.busy += e.duration; });
      w.watch.observe({ type: 'longtask' });
    });
    await tab(page, 2).click();
    await page.waitForTimeout(1500);
    back.push(await page.evaluate(() => Math.round((window as unknown as { busy: number }).busy)));
  }
  const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
  console.log(`title key ${median(typing)} ms ${typing}; mute ${median(mute)} ms ${mute}; back to Score long tasks ${median(back)} ms ${back}`);
  expect(median(mute)).toBeLessThan(500);
});

test('score first open, view switch and add note', async ({ page }) => {
  await open(page, 500);
  await page.waitForTimeout(5000); // Home is idle: Studio and Score are drawn out of sight
  const busy = (selector: string, nth = 0) => page.locator(selector).nth(nth).evaluate((el) => new Promise<number>((done) => {
    const start = performance.now();
    let ms = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) ms += Math.max(0, e.startTime + e.duration - Math.max(start, e.startTime));
    }).observe({ type: 'longtask' });
    (el as HTMLElement).click();
    setTimeout(() => done(Math.round(ms)), 1500);
  }));
  const first = await busy('[role=tab]', 2);
  const views: number[] = [];
  for (const nth of [4, 5, 3]) views.push(await busy('[role=radio]', nth)); // TAB, Thai, Staff
  await page.getByRole('radio', { name: 'Edit Mode' }).click();
  await page.waitForTimeout(800);
  const add: number[] = [];
  for (let i = 0; i < 4; i++) add.push(await busy('[id^=score-staff-bar-] > [role=button]'));
  await expect(page.locator('[id^=score-staff-bar-]').first()).toBeVisible();
  console.log(`first open ${first} ms; view switch ${views} ms; add note ${add} ms`);
  expect(first).toBeLessThan(900);
});
