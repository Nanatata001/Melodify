import { expect, test } from "@playwright/test";

function wav(): Buffer {
  const bytes = Buffer.alloc(44 + 16000 * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34); bytes.write("data", 36); bytes.writeUInt32LE(32000, 40);
  return bytes;
}

test("closing upload stops polling a submitted job", async ({ page }) => {
  let polls = 0;
  await page.route("**/config.json", route => route.fulfill({ json: {} }));
  await page.route("**/api/health", route => route.fulfill({ json: { ok: true, dev_login: true } }));
  await page.route("**/api/auth/me", route => route.fulfill({ json: { email: "test@example.com" } }));
  await page.route("**/api/queue/jobs**", route => {
    if (route.request().method() === "GET") polls++;
    return route.fulfill({ json: { queue_id: "test", status: "running", step: "transcribe", step_th: "working", position: 0, eta_s: null } });
  });
  await page.goto("/");
  await page.locator("#btnUploadTop").click();
  await page.locator("#uploadAudioInput").setInputFiles({ name: "clip.wav", mimeType: "audio/wav", buffer: wav() });
  await page.locator('input[name="uploadDest"][value="score"]').check();
  await page.locator("#consentAudio").check();
  const submitted = page.waitForRequest(req => req.url().includes("/api/queue/jobs") && req.method() === "POST");
  await page.locator("#btnConfirmUpload").click();
  await submitted;
  await page.locator("#uploadModal [data-close-modal]").first().click();
  await expect(page.locator("#uploadModal")).toBeHidden();
  await expect(page.locator("#toastContainer")).toContainText("อาจยังทำงานบนเซิร์ฟเวอร์");
  const afterClose = polls;
  await page.waitForTimeout(1600);
  expect(polls).toBe(afterClose);
});

test("closing upload stops polling a submitted YouTube job", async ({ page }) => {
  let polls = 0;
  await page.route("**/api/youtube/preview", route => route.fulfill({ json: { title: "Video", duration_sec: 60 } }));
  await page.route("**/api/youtube/import", route => route.fulfill({ json: { queue_id: "yt-test", status: "running" } }));
  await page.route("**/api/queue/jobs/**", route => {
    polls++;
    return route.fulfill({ json: { status: "running", step: "transcribe", step_th: "working" } });
  });
  await page.goto("/");
  await page.locator("#btnUploadTop").click();
  await page.locator("#uploadLinkInput").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.locator("#btnCheckUploadLink").click();
  await expect(page.locator("#uploadPreviewBox")).toContainText("Video");
  await page.locator('input[name="uploadDest"][value="score"]').check();
  await page.locator("#consentAudio").check();
  await page.locator("#btnConfirmUpload").click();
  await expect.poll(() => polls).toBeGreaterThan(0);
  await page.locator("#uploadModal [data-close-modal]").first().click();
  const afterClose = polls;
  await page.waitForTimeout(1600);
  expect(polls).toBe(afterClose);
});

test("a stale YouTube preview cannot overwrite the file selected meanwhile", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/youtube/preview", async route => {
    await held;
    await route.fulfill({ json: { title: "Old video", duration_sec: 60 } });
  });
  await page.goto("/");
  await page.locator("#btnUploadTop").click();
  await page.locator("#uploadLinkInput").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  const request = page.waitForRequest("**/api/youtube/preview");
  await page.locator("#btnCheckUploadLink").click();
  await request;
  await page.locator("#uploadAudioInput").setInputFiles({ name: "new.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.locator("#uploadPreviewBox")).toContainText("new.wav");
  release();
  await page.waitForTimeout(300);
  await expect(page.locator("#uploadPreviewBox")).toContainText("new.wav");
});

test("dropping unreadable audio reports an error", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nav-tab[data-tab="studio"]').click();
  await page.locator("#studioDropzone").evaluate(el => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["invalid"], "bad.wav", { type: "audio/wav" }));
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer }));
  });
  await expect(page.locator("#toastContainer")).toContainText("อ่านไฟล์เสียงนี้ไม่ได้");
});

test("reports the fallback tempo and assumed meter when tempo is unknown", async ({ page }) => {
  await page.route("**/config.json", route => route.fulfill({ json: {} }));
  await page.route("**/api/health", route => route.fulfill({ json: { ok: true, dev_login: true } }));
  await page.route("**/api/auth/me", route => route.fulfill({ json: { email: "test@example.com" } }));
  await page.route("**/api/queue/jobs**", route => route.fulfill({ json: {
    queue_id: "test", status: "done", result: { job_id: null, result: { events: [], estimated_bpm: null } },
  } }));
  await page.goto("/");
  await page.locator("#btnUploadTop").click();
  await page.locator("#uploadAudioInput").setInputFiles({ name: "clip.wav", mimeType: "audio/wav", buffer: wav() });
  await page.locator('input[name="uploadDest"][value="score"]').check();
  await page.locator("#consentAudio").check();
  await page.locator("#btnConfirmUpload").click();
  await expect(page.locator("#toastContainer")).toContainText("ตรวจ BPM ไม่ได้");
  await expect(page.locator("#toastContainer")).toContainText("4/4");
});
