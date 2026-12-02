import { expect, test } from "@playwright/test";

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

test.beforeEach(async ({ page }) => {
  await page.route("**/config.json", route => route.fulfill({ json: {} }));
  await page.route("**/api/health", route => route.fulfill({ json: { ok: true } }));
  await page.goto("/");
  await page.getByRole("button", { name: "เข้าใจแล้ว" }).click();
});

test("requires consent and sign in before uploading selected audio", async ({ page }) => {
  let jobs = 0;
  await page.route("**/api/queue/jobs", route => {
    jobs++;
    return route.abort();
  });
  await page.locator("#file").setInputFiles({ name: "fixture.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.locator("#segBox")).toBeVisible();
  await expect(page.locator("#fileName")).toContainText("fixture.wav");
  await expect(page.getByRole("button", { name: "ถอดโน้ต" })).toBeDisabled();
  expect(jobs).toBe(0);
});

test("retains a manually added note after reload and reopening history", async ({ page }) => {
  await page.getByText("แต่งแผ่นโน้ตเองโดยไม่ใช้เสียง").click();
  await page.locator("#manualSetup").getByLabel("ชื่อเพลง").fill("เพลงทดสอบ");
  await page.getByRole("button", { name: "สร้างแผ่นโน้ตเปล่า" }).click();
  await expect(page.locator("#scorePage")).toBeVisible();
  await expect(page.locator("#scoreTitle")).toContainText("เพลงทดสอบ");
  await page.getByLabel("เสียง (MIDI)").fill("64");
  await page.getByRole("button", { name: "เพิ่มโน้ต", exact: true }).click();
  await expect(page.locator("#status")).toContainText("เพิ่มโน้ต MIDI 64");
  await expect(page.locator("#sheet")).toContainText("ม");
  await page.reload();
  await page.getByRole("button", { name: "งานของฉัน" }).click();
  const history = page.locator("#history");
  await expect(history).toBeVisible();
  await history.getByRole("button", { name: /^เพลงทดสอบ/ }).click();
  await expect(page.locator("#scorePage")).toBeVisible();
  await expect(page.locator("#scoreTitle")).toContainText("เพลงทดสอบ");
  await expect(page.locator("#sheet")).toContainText("ม");
});

test("recovers after an unreadable audio file is replaced", async ({ page }) => {
  await page.locator("#file").setInputFiles({
    name: "broken.wav", mimeType: "audio/wav", buffer: Buffer.from("invalid audio"),
  });
  await expect(page.locator("#status")).toContainText("อ่านเสียงไฟล์นี้ไม่ได้");
  await expect(page.getByRole("button", { name: "ถอดโน้ต" })).toBeDisabled();
  await page.locator("#file").setInputFiles({ name: "recovered.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.locator("#segBox")).toBeVisible();
  await expect(page.locator("#fileName")).toContainText("recovered.wav");
  await expect(page.locator("#status")).toContainText("เลือกไว้ทั้งเพลง");
});
