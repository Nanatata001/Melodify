import { expect, test } from "@playwright/test";

test("new transcription needs a file and consent", async ({ page }) => {
  await page.goto("/new");
  const upload = page.getByRole("dialog", { name: "อัปโหลด / ลิงก์" });
  await expect(upload.getByRole("heading", { name: "อัปโหลด / ลิงก์" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "ไฟล์" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "อัดเสียง" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "ลิงก์" })).toBeVisible();
  await page.getByRole("tab", { name: "ลิงก์" }).click();
  await expect(page.getByRole("button", { name: /ถอดโน้ต/ })).toBeDisabled();
  await page.getByRole("tab", { name: "ไฟล์" }).click();
  await expect(page.getByText("ลายใหญ่", { exact: true })).toBeVisible();
  await expect(page.getByText("ลายเล็ก", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /ถอดโน้ต/ })).toBeDisabled();
  await expect(page.getByText(/ยังขาด/)).toContainText("เลือกเสียง");
  await upload.getByRole("button", { name: "กลับ", exact: true }).click();
  await expect(upload).toHaveCount(0);
  await expect(page).toHaveURL("/");
});

test("remembers a draft across reload and asks for the sound again", async ({ page }) => {
  const seconds = 12;
  const rate = 8000;
  const pcmBytes = seconds * rate * 2;
  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(pcmBytes, 40);

  await page.goto("/new");
  const selectAudio = async () => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "เลือกไฟล์เสียงหรือวิดีโอ" }).click();
    await (await chooser).setFiles({ name: "draft.wav", mimeType: "audio/wav", buffer: wav });
    await expect(page.getByText("เลือกช่วงที่จะถอด", { exact: true })).toBeVisible();
  };
  await page.getByRole("textbox", { name: "ชื่อท่อน" }).fill("ท่อนทดสอบร่าง");
  await selectAudio();
  await expect.poll(() => page.evaluate(() =>
    Object.values((JSON.parse(localStorage.getItem("melodify-state-v1") ?? "{}").workspaces ?? {}) as Record<string, { draft?: { audioHint?: { name?: string } } }>).find((workspace) => workspace.draft?.audioHint)?.draft?.audioHint?.name
  )).toBe("draft.wav");
  // Give the pending draft a shorter saved range to verify restoration separately from the default.
  await page.evaluate(() => {
    const key = "melodify-new-draft-v1";
    const pending = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!pending?.draft) throw new Error("Pending draft fixture was not persisted");
    pending.draft.sel = [2, 8];
    localStorage.setItem(key, JSON.stringify(pending));
  });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "ชื่อท่อน" })).toHaveValue("ท่อนทดสอบร่าง");
  await expect(page.getByText(/มีร่างที่ทำค้างไว้/)).toBeVisible();
  await expect(page.getByRole("button", { name: "ถอดโน้ต", exact: true })).toBeDisabled();
  await expect(page.getByText(/0:02–0:08/).first()).toBeVisible();
});

function silentWav(seconds: number, rate = 8000): Buffer {
  const pcmBytes = seconds * rate * 2;
  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(pcmBytes, 40);
  return wav;
}

test("a direct file link is fetched by the worker and opens the range picker", async ({ page }) => {
  const cors = {
    "access-control-allow-origin": "http://127.0.0.1:4180",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type, authorization, x-melodify-session",
  };
  const fetched: string[] = [];
  await page.route("https://api.melodify.test/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (path === "/api/health") return route.fulfill({ headers: cors, json: { ok: true, youtube_import_enabled: false } });
    if (path === "/api/media/fetch") {
      fetched.push(JSON.parse(req.postData() ?? "{}").url);
      return route.fulfill({ status: 202, headers: cors, json: { job_id: "j1", status: "pending" } });
    }
    if (path === "/api/media/jobs/j1") {
      return route.fulfill({ headers: cors, json: { status: "done", result: { title: "song.wav", audio_url: "/api/youtube/audio/tok" } } });
    }
    if (path === "/api/youtube/audio/tok") {
      return route.fulfill({ headers: { ...cors, "content-type": "audio/wav" }, body: silentWav(6) });
    }
    return route.fulfill({ status: 401, headers: cors, json: { detail: "login" } });
  });

  await page.goto("/new");
  await page.getByRole("tab", { name: "ลิงก์" }).click();
  const link = page.getByRole("textbox", { name: "ลิงก์วิดีโอหรือไฟล์เสียง" });
  await link.fill("ftp://files.example/song.wav");
  await page.getByRole("button", { name: "ดึงตัวอย่างเสียง" }).click();
  await expect(page.getByText("ลิงก์ไม่ถูกต้อง ต้องขึ้นต้นด้วย http:// หรือ https://")).toBeVisible();
  expect(fetched).toEqual([]);

  await link.fill("https://files.example/song.wav");
  await page.getByRole("button", { name: "ดึงตัวอย่างเสียง" }).click();
  await expect(page.getByText("เลือกช่วงที่จะถอด", { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(fetched).toEqual(["https://files.example/song.wav"]);
});

test("a TikTok link goes through the platform fetch and works without a reported duration", async ({ page }) => {
  const cors = {
    "access-control-allow-origin": "http://127.0.0.1:4180",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type, authorization, x-melodify-session",
  };
  const previewed: string[] = [];
  await page.route("https://api.melodify.test/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (path === "/api/health") return route.fulfill({ headers: cors, json: { ok: true, youtube_import_enabled: true } });
    if (path === "/api/youtube/preview") {
      previewed.push(JSON.parse(req.postData() ?? "{}").url);
      return route.fulfill({ status: 202, headers: cors, json: { job_id: "j2", status: "pending" } });
    }
    if (path === "/api/media/jobs/j2") {
      return route.fulfill({ headers: cors, json: { status: "done", result: { title: "clip", duration_s: null, audio_url: "/api/youtube/audio/tok2" } } });
    }
    if (path === "/api/youtube/audio/tok2") {
      return route.fulfill({ headers: { ...cors, "content-type": "audio/wav" }, body: silentWav(5) });
    }
    return route.fulfill({ status: 401, headers: cors, json: { detail: "login" } });
  });

  await page.goto("/new");
  await page.getByRole("tab", { name: "ลิงก์" }).click();
  await page.getByRole("textbox", { name: "ลิงก์วิดีโอหรือไฟล์เสียง" }).fill("https://www.tiktok.com/@artist/video/7212345678901234567");
  await page.getByRole("button", { name: "ดึงตัวอย่างเสียง" }).click();
  await expect(page.getByText("เลือกช่วงที่จะถอด", { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(previewed).toEqual(["https://www.tiktok.com/@artist/video/7212345678901234567"]);
});
