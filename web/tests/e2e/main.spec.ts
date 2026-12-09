import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

// A short valid PCM file keeps this test independent of user recordings.
function wav(): Buffer {
  const sampleRate = 8_000;
  const samples = sampleRate * 2;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(8000 * Math.sin(i * 2 * Math.PI * 440 / sampleRate)), 44 + i * 2);
  return bytes;
}

const SHARE_TOKEN = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; // 45 chars, matches /^[A-Za-z0-9_-]{40,100}$/

let queueJobHits: string[] = [];

test.beforeEach(async ({ page }) => {
  queueJobHits = [];
  await page.route("**/config.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/health", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  await page.route(/\/api\/queue\/jobs/, (route) => {
    queueJobHits.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({
      json: { queue_id: "e2e-queue", status: "done", step: "done", step_th: "done", position: 0, eta_s: null, result: null },
    });
  });
  await page.goto("/");
});

test("requires audio consent before queuing server transcription", async ({ page }) => {
  await page.locator("#btnUploadTop").click();
  await page.locator("#uploadAudioInput").setInputFiles({ name: "fixture.wav", mimeType: "audio/wav", buffer: wav() });
  await page.locator('input[name="uploadDest"][value="score"]').check();
  await expect(page.locator("#consentAudio")).not.toBeChecked();
  await page.locator("#btnConfirmUpload").click();
  expect(queueJobHits.length).toBe(0);
});

test("external audio pause updates score playback controls", async ({ page }) => {
  await page.locator("#btnUploadTop").click();
  await page.locator("#uploadAudioInput").setInputFiles({ name: "fixture.wav", mimeType: "audio/wav", buffer: wav() });
  await page.locator("#btnConfirmUpload").click();
  await expect(page.locator("#uploadModal")).toBeHidden();
  await page.locator('.nav-tab[data-tab="score"]').click();
  await page.locator("#btnScoreAudioToggle").click();
  const audio = page.locator("#scoreRealAudioEl");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  await audio.evaluate((el: HTMLAudioElement) => el.pause());
  await expect(page.locator("#btnScoreAudioToggle")).not.toContainText("หยุดชั่วคราว");
});

test("composes via fretboard, syncs to SVG Tab Book, opens inspector, and persists across reload", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="score"]').click();
  await expect(page.locator("#phinFretboardGrid")).toBeVisible();
  await page.locator("#phinFretboardGrid .fret-btn").first().click();
  await expect(page.locator("#tabSheetContainer svg.tabrow")).toBeVisible();
  await page.locator("#tabSheetContainer g.n[data-i]").first().click();
  await expect(page.locator("#dock")).toBeVisible();
  await expect(page.locator("#inspector")).toBeVisible();

  await page.reload();
  await page.locator('.nav-tab[data-tab="score"]').click();
  await expect(page.locator("#tabSheetContainer svg.tabrow")).toBeVisible();
});

test("opens international Thai tab reading guide modal", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="score"]').click();
  await page.locator("#btnOpenTabGuide").click();
  const modal = page.locator("#tabGuideModal");
  await expect(modal).toBeVisible();
  await expect(modal).toContainText("Hammer-on");
  await expect(modal).toContainText("Pull-off");
});

test("exports MusicXML and MIDI files from Publish view", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="publish"]').click();

  await page.locator("#pubFormatSelect").selectOption("musicxml");
  const musicXmlDownload = page.waitForEvent("download");
  await page.locator("#btnExportNow").click();
  const musicXml = await musicXmlDownload;
  expect(musicXml.suggestedFilename()).toContain(".musicxml");
  const musicXmlPath = await musicXml.path();
  const musicXmlContent = readFileSync(musicXmlPath, "utf8");
  expect(musicXmlContent).toContain("<score-partwise");

  await page.locator("#pubFormatSelect").selectOption("mid");
  const midiDownload = page.waitForEvent("download");
  await page.locator("#btnExportNow").click();
  const midi = await midiDownload;
  expect(midi.suggestedFilename()).toContain(".mid");
});

test("renders Studio multitrack layers, add layer, and more tools popover", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="studio"]').click();
  // a new browser starts with one empty project (one lead layer)
  await expect(page.locator("#studioTracksList .track-row")).toHaveCount(1);
  await page.locator("#btnAddLayer").click();
  await expect(page.locator("#studioTracksList .track-row")).toHaveCount(2);
  await page.locator("#btnMoreStudioTools").click();
  await expect(page.locator("#moreToolsPopover")).toBeVisible();
});

test("mounts share view when #share token is present", async ({ page }) => {
  await page.route("**/api/share/*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      json: {
        name: "แชร์ทดสอบ",
        sections: [
          {
            name: "ท่อนแชร์ 1",
            position: 0,
            start_s: 0,
            end_s: 4,
            duration_s: 4,
            content: {
              events: [{ midi_pitch: 69, start_ms: 0, end_ms: 500 }],
              instrument: "phin",
              lai: "yai",
              tuning: "yai",
              bpm: 100,
            },
          },
        ],
      },
    }),
  );
  await page.goto(`/#share=${SHARE_TOKEN}`);
  // Hash-only navigations can be treated as same-document; force a full reload
  // so the module-level share-route check re-evaluates location.hash.
  await page.reload();
  const sharePage = page.locator("#sharePage");
  await expect(sharePage).toBeVisible();
  await expect(sharePage).toContainText("แชร์ทดสอบ");
});

test("Thai 8-room table: clicking a note selects it and opens the inspector with slide and accent", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="score"]').click();
  await page.locator("#phinFretboardGrid .fret-btn").first().click();
  await page.locator("#phinFretboardGrid .fret-btn").nth(2).click();
  const cell = page.locator("#thaiBarsGrid .thai-cell[role='button']").first();
  await expect(cell).toBeVisible();
  await cell.click();
  await expect(page.locator("#dock")).toBeVisible();
  await expect(page.locator("#thaiBarsGrid .thai-cell.sel")).toHaveCount(1);
  await expect(page.locator("#inspector")).toContainText("สไลด์");
  // accent toggles on and renders the ">" chevron on the TAB
  await page.locator("#inspector button", { hasText: "เน้น" }).click();
  await expect(page.locator("#tabSheetContainer path.accent")).toHaveCount(1);
});

test("Publish offers the three A4 print layouts", async ({ page }) => {
  await page.locator('.nav-tab[data-tab="publish"]').click();
  const sel = page.locator("#pdfLayoutSelect");
  await expect(sel.locator("option")).toHaveText(["แท็บสากล + โน้ตไทย", "แท็บสากลล้วน", "ตารางโน้ตไทย 8 ห้อง"]);
});
