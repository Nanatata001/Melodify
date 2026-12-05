import { expect, test } from "@playwright/test";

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
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(8000 * Math.sin((i * 2 * Math.PI * 440) / sampleRate)), 44 + i * 2);
  return bytes;
}

test.beforeEach(async ({ page }) => {
  await page.route("**/config.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/health", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: { detail: "unauthenticated" } }));
});

test("requires audio consent before queuing server transcription", async ({ page }) => {
  let jobs = 0;
  await page.route("**/api/queue/jobs", (route) => {
    jobs++;
    return route.abort();
  });

  await page.goto("/");
  await page.locator("#btnUploadTop").click();
  await expect(page.locator("#uploadModal")).toBeVisible();
  await page.locator("#uploadAudioInput").setInputFiles({ name: "fixture.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.locator("#uploadPreviewBox")).toContainText("fixture.wav");
  await page.locator('input[name="uploadDest"][value="score"]').check();
  await expect(page.locator("#consentAudio")).not.toBeChecked();
  await page.locator("#btnConfirmUpload").click();
  await expect(page.locator("#toastContainer")).toContainText("ยินยอม");
  expect(jobs).toBe(0);
});

test("composes via fretboard, syncs to SVG Tab Book, opens inspector, and persists across reload", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nav-tab[data-tab="score"]').click();
  await expect(page.locator("#view-score")).toBeVisible();

  await page.locator("#btnClearScore").click();
  await page.locator("#confirmModalOk").click();

  await page.locator("#phinFretboardGrid .fret-btn").first().click();
  await expect(page.locator("#tabSheetContainer svg.tabrow")).toBeVisible();

  await page.locator("#tabSheetContainer g.n[data-i]").first().click();
  await expect(page.locator("#dock")).toBeVisible();
  await expect(page.locator("#inspector")).not.toBeEmpty();

  await page.reload();
  await page.locator('.nav-tab[data-tab="score"]').click();
  await expect(page.locator("#tabSheetContainer svg.tabrow")).toBeVisible();
  await expect(page.locator("#tabSheetContainer g.n[data-i]")).toHaveCount(1);
});

test("opens international Thai tab reading guide modal", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nav-tab[data-tab="score"]').click();
  await page.locator("#btnOpenTabGuide").click();
  await expect(page.locator("#tabGuideModal")).toBeVisible();
  await expect(page.locator("#tabGuideBody")).toContainText("Hammer-on");
  await expect(page.locator("#tabGuideBody")).toContainText("Pull-off");
});

test("exports MusicXML and MIDI files from Publish view", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nav-tab[data-tab="publish"]').click();
  await expect(page.locator("#view-publish")).toBeVisible();

  await page.locator("#pubFileNameInput").fill("e2e-phin-test");
  await page.locator("#pubFormatSelect").selectOption("musicxml");
  const [xmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#btnExportNow").click(),
  ]);
  expect(xmlDownload.suggestedFilename()).toBe("e2e-phin-test.musicxml");
  const xmlStream = await xmlDownload.createReadStream();
  const chunks: Buffer[] = [];
  if (xmlStream) {
    for await (const chunk of xmlStream) chunks.push(Buffer.from(chunk));
  }
  expect(Buffer.concat(chunks).toString("utf8")).toContain("<score-partwise");

  await page.locator("#pubFormatSelect").selectOption("mid");
  const [midDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#btnExportNow").click(),
  ]);
  expect(midDownload.suggestedFilename()).toBe("e2e-phin-test.mid");
});

test("renders Studio multitrack layers, adds a layer, and opens more tools popover", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nav-tab[data-tab="studio"]').click();
  await expect(page.locator("#view-studio")).toBeVisible();

  const initialCount = await page.locator("#studioTracksList .track-row").count();
  expect(initialCount).toBeGreaterThanOrEqual(1);

  await page.locator("#btnAddLayer").click();
  await expect(page.locator("#studioTracksList .track-row")).toHaveCount(initialCount + 1);

  await page.locator("#btnMoreStudioTools").click();
  await expect(page.locator("#moreToolsPopover")).toBeVisible();
});

test("mounts share view when #share token is present", async ({ page }) => {
  const token = "a".repeat(48);
  await page.route(`**/api/share/${token}`, (route) =>
    route.fulfill({
      json: {
        name: "ลายพิณแชร์ทดสอบ",
        sections: [
          {
            name: "ท่อนที่ 1",
            position: 0,
            start_s: 0,
            end_s: 2,
            duration_s: 2,
            content: {
              instrument: "phin",
              lai: "yai",
              tuning: "yai",
              bpm: 108,
              events: [{ id: 0, start_ms: 0, end_ms: 500, midi_pitch: 69, legato_marker: null, confidence: 1 }],
            },
          },
        ],
      },
    }),
  );

  await page.goto(`/#share=${token}`);
  await expect(page.locator("#sharePage")).toBeVisible();
  await expect(page.locator("#sharePage")).toContainText("ลายพิณแชร์ทดสอบ");
});
