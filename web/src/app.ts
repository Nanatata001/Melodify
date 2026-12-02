/** Phone-app pieces: cached app shell, install button, and microphone recording. */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface AppHooks {
  onRecorded: (file: File) => void;
  status: (msg: string, kind?: "" | "err" | "ok") => void;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function registerServiceWorker() {
  // Service workers need a secure context (https or localhost); production builds only.
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("service worker", e));
}

function setupInstall(hooks: AppHooks) {
  const btn = $<HTMLButtonElement>("installBtn");
  const nav = navigator as Navigator & { install?: () => Promise<void> };
  const supportsWebInstall = typeof nav.install === "function";
  let deferred: BeforeInstallPromptEvent | undefined;
  if (supportsWebInstall) btn.hidden = false;
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    if (!supportsWebInstall) btn.hidden = false;
  });
  addEventListener("appinstalled", () => {
    btn.hidden = true;
    hooks.status("ติดตั้งแอปแล้ว เปิดจากหน้าจอหลักได้เลย", "ok");
  });
  btn.onclick = async () => {
    if (btn.getAttribute("aria-disabled") === "true") return;
    btn.setAttribute("aria-disabled", "true");
    try {
      if (supportsWebInstall) {
        await nav.install!(); // must run inside the click for user activation
        btn.hidden = true;
      } else if (deferred) {
        const ev = deferred;
        deferred = undefined; // single use
        await ev.prompt();
        const { outcome } = await ev.userChoice;
        if (outcome !== "accepted") hooks.status("ยกเลิกการติดตั้ง");
        if (!deferred) btn.hidden = true;
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") console.error(e);
    } finally {
      btn.removeAttribute("aria-disabled");
    }
  };
}

function pickMime(): string {
  for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

function setupRecording(hooks: AppHooks) {
  const btn = $<HTMLButtonElement>("recordBtn");
  // getUserMedia exists only in a secure context (https or localhost)
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return;
  btn.hidden = false;
  let rec: MediaRecorder | null = null;
  let timer = 0;
  const label = btn.querySelector(".label")!;

  btn.onclick = async () => {
    if (rec) {
      rec.stop();
      return;
    }
    let stream: MediaStream;
    try {
      // Music, not speech: turn off the voice-call processing that would eat plucks and drones.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      hooks.status(`เปิดไมค์ไม่ได้: ${(e as Error).name === "NotAllowedError" ? "ไม่ได้รับอนุญาต" : (e as Error).message}`, "err");
      return;
    }
    const mime = pickMime();
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec = r;
    const chunks: Blob[] = [];
    const t0 = Date.now();
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      rec = null;
      btn.setAttribute("aria-pressed", "false");
      label.textContent = "อัดเสียง";
      const type = r.mimeType || mime || "audio/webm";
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const stamp = new Date().toLocaleString("sv-SE").replace(/[: ]/g, "-").slice(0, 16);
      const file = new File(chunks, `อัดเสียง-${stamp}.${ext}`, { type, lastModified: Date.now() });
      if (file.size) hooks.onRecorded(file);
    };
    r.start(1000);
    btn.setAttribute("aria-pressed", "true");
    const tick = () => (label.textContent = `หยุด ${Math.floor((Date.now() - t0) / 1000)} วิ`);
    tick();
    timer = window.setInterval(tick, 500);
    hooks.status("กำลังอัด… เล่นพิณใกล้ๆ มือถือ แล้วกดหยุด");
  };
}

export function initApp(hooks: AppHooks) {
  registerServiceWorker();
  setupInstall(hooks);
  setupRecording(hooks);
}
