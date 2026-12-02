import { parseYouTubeLink, type YouTubeLink } from "./youtube-link";

export interface YoutubePanelOptions {
  onPickFile?: () => void;
  onRecord?: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Mount a YouTube reference player. The returned disposer removes its listeners and UI. */
export function mountYoutubePanel(
  container: HTMLElement,
  options: YoutubePanelOptions = {},
): { dispose: () => void } {
  const root = el("section", "card youtube-panel");
  root.setAttribute("aria-labelledby", "youtube-panel-title");

  const heading = el("h2", undefined, "เปิดวิดีโอ YouTube เป็นข้อมูลอ้างอิง");
  heading.id = "youtube-panel-title";
  heading.style.margin = "0";

  const explanation = el("p", "muted",
    "วิดีโอในหน้านี้ใช้สำหรับเปิดดูและฟังเพื่ออ้างอิงเท่านั้น หากต้องการถอดเสียง ให้อัปโหลดไฟล์เสียงที่คุณเป็นเจ้าของหรือได้รับอนุญาตให้ใช้งาน หรือใช้ไฟล์บันทึกเสียงของคุณเอง");
  const form = el("form", "row");
  const label = el("label");
  label.htmlFor = "youtube-reference-url";
  label.textContent = "ลิงก์วิดีโอ YouTube";
  const input = el("input");
  input.id = "youtube-reference-url";
  input.name = "youtube-url";
  input.type = "url";
  input.setAttribute("autocomplete", "url");
  input.placeholder = "https://www.youtube.com/watch?v=…";
  input.setAttribute("aria-describedby", "youtube-panel-help youtube-panel-status");
  input.style.flex = "1 1 320px";
  const submit = el("button", "primary", "เปิดวิดีโอ");
  submit.type = "submit";
  const transcribeBtn = el("button", "ghost", "ถอดโน้ตจากลิงก์นี้");
  transcribeBtn.type = "button";
  form.append(label, input, submit, transcribeBtn);

  const help = el("p", "small muted", "รองรับลิงก์วิดีโอ YouTube แบบปกติ, Shorts และ youtu.be");
  help.id = "youtube-panel-help";
  const status = el("p", "muted");
  status.id = "youtube-panel-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const player = el("div", "youtube-player");
  player.setAttribute("aria-live", "polite");

  const dialog = el("dialog", "yt-dialog");
  dialog.setAttribute("aria-labelledby", "yt-dialog-title");
  dialog.setAttribute("aria-describedby", "yt-dialog-desc");

  const dialogTitle = el("h3", undefined, "ไม่สามารถถอดโน้ตจากลิงก์ YouTube โดยตรงได้");
  dialogTitle.id = "yt-dialog-title";
  dialogTitle.style.marginTop = "0";

  const dialogBody = el(
    "p",
    undefined,
    "วิดีโอ YouTube สามารถเปิดดูและฟังอ้างอิงในแอปได้ แต่แอปไม่สามารถดึงเสียงจากลิงก์ YouTube มาถอดโน้ตโดยตรงได้เนื่องจากเงื่อนไขการใช้งานและลิขสิทธิ์ของ YouTube",
  );
  dialogBody.id = "yt-dialog-desc";

  const dialogHint = el(
    "p",
    "small muted",
    "แนะนำให้ใช้ไฟล์เสียงในเครื่องหรืออัดเสียงพิณโดยตรงเพื่อถอดโน้ต หรือเปิดวิดีโอไว้ฟังเทียบจังหวะ",
  );

  const dialogActions = el("div", "row");
  const pickFileBtn = el("button", "primary", "เลือกไฟล์เสียงในเครื่อง");
  pickFileBtn.type = "button";
  const recordBtn = el("button", undefined, "อัดเสียงพิณเลย");
  recordBtn.type = "button";
  const openRefBtn = el("button", "ghost", "เปิดฟังอ้างอิงแทน");
  openRefBtn.type = "button";
  openRefBtn.hidden = true;
  const closeBtn = el("button", "ghost", "ปิด");
  closeBtn.type = "button";
  dialogActions.append(pickFileBtn, recordBtn, openRefBtn, closeBtn);
  dialog.append(dialogTitle, dialogBody, dialogHint, dialogActions);

  root.append(heading, explanation, form, help, status, player, dialog);
  container.append(root);

  let pendingRefLink: YouTubeLink | null = null;

  const closeDialog = () => {
    if (typeof dialog.close === "function") {
      if (dialog.open) dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
  };

  const openDialog = () => {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  };

  const renderPlayer = (link: YouTubeLink) => {
    player.replaceChildren();
    input.removeAttribute("aria-invalid");
    status.textContent = "กำลังแสดงวิดีโอสำหรับอ้างอิง";
    status.className = "muted";

    // The parser reconstructs this URL from a validated video ID on a fixed host.
    const frame = el("iframe");
    frame.title = "วิดีโอ YouTube สำหรับอ้างอิง";
    frame.src = link.embedUrl;
    frame.loading = "lazy";
    frame.referrerPolicy = "no-referrer";
    frame.allow = "encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.style.width = "100%";
    frame.style.aspectRatio = "16 / 9";
    frame.style.border = "0";
    player.append(frame);

    const original = el("a", undefined, "เปิดวิดีโอต้นฉบับบน YouTube");
    original.href = `https://www.youtube.com/watch?v=${encodeURIComponent(link.videoId)}`;
    original.target = "_blank";
    original.rel = "noopener noreferrer";
    original.style.display = "inline-block";
    original.style.marginTop = "8px";
    player.append(original);
  };

  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    player.replaceChildren();
    const parsed = parseYouTubeLink(input.value);
    if (!parsed.ok) {
      status.textContent = parsed.message;
      status.className = "muted err";
      input.setAttribute("aria-invalid", "true");
      return;
    }

    renderPlayer(parsed.value);
  };

  const onTranscribeClick = () => {
    const parsed = parseYouTubeLink(input.value);
    if (!parsed.ok) {
      pendingRefLink = null;
      openRefBtn.hidden = true;
      status.textContent = parsed.message;
      status.className = "muted err";
      input.setAttribute("aria-invalid", "true");
    } else {
      pendingRefLink = parsed.value;
      openRefBtn.hidden = false;
      input.removeAttribute("aria-invalid");
      if (status.classList.contains("err")) {
        status.textContent = "";
        status.className = "muted";
      }
    }
    openDialog();
  };

  const onPickFile = () => {
    closeDialog();
    options.onPickFile?.();
  };

  const onRecord = () => {
    closeDialog();
    options.onRecord?.();
  };

  const onOpenRef = () => {
    closeDialog();
    if (pendingRefLink) renderPlayer(pendingRefLink);
  };

  const onDialogClick = (event: MouseEvent) => {
    if (event.target === dialog) closeDialog();
  };

  form.addEventListener("submit", onSubmit);
  transcribeBtn.addEventListener("click", onTranscribeClick);
  pickFileBtn.addEventListener("click", onPickFile);
  recordBtn.addEventListener("click", onRecord);
  openRefBtn.addEventListener("click", onOpenRef);
  closeBtn.addEventListener("click", closeDialog);
  dialog.addEventListener("click", onDialogClick);

  return {
    dispose() {
      form.removeEventListener("submit", onSubmit);
      transcribeBtn.removeEventListener("click", onTranscribeClick);
      pickFileBtn.removeEventListener("click", onPickFile);
      recordBtn.removeEventListener("click", onRecord);
      openRefBtn.removeEventListener("click", onOpenRef);
      closeBtn.removeEventListener("click", closeDialog);
      dialog.removeEventListener("click", onDialogClick);
      closeDialog();
      dialog.remove();
      root.remove();
    },
  };
}
