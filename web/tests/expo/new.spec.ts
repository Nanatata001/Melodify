import { expect, test } from "@playwright/test";

test("new transcription needs a file and consent", async ({ page }) => {
  await page.goto("/new");
  await expect(page.getByText("ถอดลายใหม่")).toBeVisible();
  await expect(page.getByRole("tab", { name: "ไฟล์" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "อัดเสียง" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "YouTube" })).toBeVisible();
  await page.getByRole("tab", { name: "YouTube" }).click();
  await expect(page.getByText(/ระบบจะไม่ดึงเสียงจาก YouTube/)).toBeVisible();
  await expect(page.getByRole("button", { name: /ถอดโน้ต/ })).toBeDisabled();
  await page.getByRole("tab", { name: "ไฟล์" }).click();
  await expect(page.getByText("ลายใหญ่", { exact: true })).toBeVisible();
  await expect(page.getByText("ลายเล็ก", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /ถอดโน้ต/ })).toBeDisabled();
  await expect(page.getByText(/ยังขาด/)).toContainText("เลือกเสียง");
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
  // Give the fixture a shorter saved range to verify restoration separately from the default.
  await page.evaluate(() => {
    const key = "melodify-state-v1";
    const state = JSON.parse(localStorage.getItem(key) ?? "{}");
    const workspaces = state.workspaces as Record<string, { draft: { audioHint?: { name: string }; sel: number[] } }>;
    const workspace = Object.values(workspaces).find((item) => item.draft?.audioHint?.name === "draft.wav");
    if (!workspace) throw new Error("Draft fixture was not persisted");
    workspace.draft.sel = [2, 8];
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "ชื่อท่อน" })).toHaveValue("ท่อนทดสอบร่าง");
  await expect(page.getByText(/ค่าที่ตั้งยังอยู่/)).toBeVisible();
  await expect(page.getByRole("button", { name: "ถอดโน้ต", exact: true })).toBeDisabled();
  await selectAudio();
  await expect(page.getByText(/0:02–0:08/)).toBeVisible();
});

test("built-in samples open in practice without becoming the latest personal project", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "ฝึกต่อ", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "ลองฝึกจากตัวอย่าง" }).click();
  await expect(page.getByRole("heading", { name: "คลังชุมชน" })).toBeVisible();
  await page.getByRole("button", { name: "ฝึกอินโทร", exact: true }).click();
  await expect(page.getByRole("button", { name: "เล่น", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "คัดลอกไปแก้" })).toHaveCount(0);
  await expect(page).toHaveURL(/sample=1/);
});
