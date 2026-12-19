/**
 * Melody Studio v1.3 — lightweight runtime i18n.
 *
 * Dictionaries live in `web/public/lang/{code}.json` and are fetched on demand, then
 * cached in memory. A small synchronous fallback covers the essential status/button
 * keys so the first paint (and failed fetches) never show raw key names.
 *
 * DOM contracts:
 * - `[data-i18n]`             → element.textContent
 * - `[data-i18n-placeholder]` → element.placeholder
 * - `[data-i18n-title]`       → element.title
 * - `[data-i18n-aria]`        → element aria-label
 */

export const SUPPORTED_LANGS = ["th", "en", "zh", "yue", "nan", "ja"] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];

export const LANG_LABELS: Record<Lang, { label: string; short: string }> = {
  th: { label: "ไทย (TH)", short: "ไทย" },
  en: { label: "English (EN)", short: "EN" },
  zh: { label: "中文 简体 (ZH)", short: "中文" },
  yue: { label: "粵語 (YUE)", short: "粵語" },
  nan: { label: "閩南語 (NAN)", short: "閩南" },
  ja: { label: "日本語 (JA)", short: "日本語" },
};

export const DEFAULT_LANG: Lang = "th";
export const LANG_STORAGE_KEY = "melody_studio_v13_lang";

type Dict = Record<string, string>;

/** Minimal synchronous fallback — only keys the first paint depends on. */
const FALLBACK_TH: Dict = {
  navHome: "หน้าหลัก",
  navStudio: "Studio",
  navScore: "โน้ต & หน้ากระดาษ",
  navPublish: "ส่งออก",
  btnUploadTop: "อัปโหลด / ลิงก์",
  btnPanicStop: "หยุดทั้งหมด",
  btnLogin: "เข้าสู่ระบบ",
  btnSettings: "ตั้งค่า",
  btnShortcuts: "คีย์ลัด",
  footerReady: "พร้อมใช้งาน · IndexedDB Audio Ready",
  footerSaved: "บันทึกแล้ว",
  footerQuotaErr: "พื้นที่จัดเก็บเต็ม — กดส่งออก Snapshot เพื่อสำรอง",
  btnPlay: "เล่น",
  btnPause: "พัก",
  btnStop: "หยุด",
  btnRec: "อัดเสียง",
  btnRew: "กรอหลัง",
  btnFf: "กรอหน้า",
  btnSplit: "ตัดแบ่ง",
  btnTrim: "ตัดขอบ",
  btnLoop: "วนลูป",
  btnClick: "เมโทรโนม",
  btnEq: "EQ 3 ย่าน",
  btnExportNow: "ส่งออกและดาวน์โหลด",
  btnConfirm: "ยืนยัน",
  btnCancel: "ยกเลิก",
  btnClose: "ปิด",
  toastSaved: "บันทึกการเปลี่ยนแปลงแล้ว",
  toastStopped: "หยุดเสียงและการเล่นทั้งหมดแล้ว",
  dbImported: "นำเข้าไฟล์สำรอง Snapshot เรียบร้อย",
  dbImportBad: "ไฟล์ Snapshot ไม่ถูกต้อง",
  missingAudioWarn: "กรุณาเลือกไฟล์เสียงเดิมอีกครั้ง",
  studioEmptyTimeline: "ยังไม่มีคลิป — กด โหลดเสียงเดโม หรือ อัปโหลด / ลิงก์",
  speedNormal: "ปกติ 1×",
  cassetteIdle: "พร้อมเล่น",
  cassettePlaying: "กำลังเล่น",
};

const FALLBACK_EN: Dict = {
  navHome: "Home",
  navStudio: "Studio",
  navScore: "Score & A4",
  navPublish: "Export",
  btnUploadTop: "Upload / Link",
  btnPanicStop: "Stop All",
  btnLogin: "Sign In",
  btnSettings: "Settings",
  btnShortcuts: "Shortcuts",
  footerReady: "Ready · IndexedDB Audio Storage",
  footerSaved: "Saved",
  footerQuotaErr: "Storage full — please Export Snapshot",
  btnPlay: "Play",
  btnPause: "Pause",
  btnStop: "Stop",
  btnRec: "Record",
  btnRew: "Rewind",
  btnFf: "Fast-Fwd",
  btnSplit: "Split",
  btnTrim: "Trim",
  btnLoop: "Loop",
  btnClick: "Click",
  btnEq: "3-Band EQ",
  btnExportNow: "Export & Download",
  btnConfirm: "Confirm",
  btnCancel: "Cancel",
  btnClose: "Close",
  toastSaved: "Changes saved",
  toastStopped: "Stopped all playback",
  dbImported: "Imported Snapshot backup",
  dbImportBad: "Invalid Snapshot JSON file",
  missingAudioWarn: "Please re-select original audio file",
  studioEmptyTimeline: "No clips yet — click Load Demo or Upload / Link",
  speedNormal: "Normal 1×",
  cassetteIdle: "READY",
  cassettePlaying: "PLAYING",
};

const FALLBACKS: Partial<Record<Lang, Dict>> = { th: FALLBACK_TH, en: FALLBACK_EN };

const dictCache = new Map<Lang, Dict>();
const loadCache = new Map<Lang, Promise<Dict>>();

let currentLang: Lang = DEFAULT_LANG;
let currentDict: Dict = FALLBACK_TH;
let currentFallback: Dict = FALLBACK_TH;

export function isLang(value: unknown): value is Lang {
  return typeof value === "string" && (SUPPORTED_LANGS as readonly string[]).includes(value);
}

function assetBase(): string {
  const env = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL || "/";
  return base.endsWith("/") ? base : `${base}/`;
}

function normalizeDict(json: unknown): Dict {
  if (!json || typeof json !== "object") return {};
  const out: Dict = {};
  for (const [key, value] of Object.entries(json as Record<string, unknown>)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function fallbackFor(lang: Lang): Dict {
  return FALLBACKS[lang] ?? FALLBACK_EN;
}

async function loadDict(lang: Lang): Promise<Dict> {
  const cached = dictCache.get(lang);
  if (cached) return cached;

  const pending = loadCache.get(lang);
  if (pending) return pending;

  const request = fetch(`${assetBase()}lang/${lang}.json`, { cache: "no-cache" })
    .then((res) => {
      if (!res.ok) throw new Error(`i18n: ${lang} → HTTP ${res.status}`);
      return res.json() as Promise<unknown>;
    })
    .then((json) => {
      const dict = normalizeDict(json);
      if (!Object.keys(dict).length) throw new Error(`i18n: ${lang} dictionary is empty`);
      dictCache.set(lang, dict);
      loadCache.delete(lang);
      return dict;
    })
    .catch(() => {
      loadCache.delete(lang);
      // Keep the fallback active; the next setLang()/initI18n() retries the fetch.
      return fallbackFor(lang);
    });

  loadCache.set(lang, request);
  return request;
}

function applyDict(lang: Lang, dict: Dict): void {
  currentLang = lang;
  currentDict = dict;
  currentFallback = fallbackFor(lang);
}

function lookup(key: string): string | undefined {
  return currentDict[key] ?? currentFallback[key];
}

/** Resolve a translation key; `fallback` is used when no dictionary entry exists. */
export function t(key: string, fallback?: string): string {
  return lookup(key) ?? fallback ?? key;
}

export function getLang(): Lang {
  return currentLang;
}

/** Translate every `[data-i18n*]` node under `root` (defaults to `document`). */
export function applyI18nDom(root: ParentNode = document): void {
  const scope = root;

  scope.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (!key) return;
    const value = lookup(key);
    if (value !== undefined) el.textContent = value;
  });

  scope.querySelectorAll<HTMLElement>("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (!key) return;
    const value = lookup(key);
    if (value === undefined) return;
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement
    ) {
      el.placeholder = value;
    } else {
      el.setAttribute("placeholder", value);
    }
  });

  scope.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    const key = el.dataset.i18nTitle;
    if (!key) return;
    const value = lookup(key);
    if (value !== undefined) el.title = value;
  });

  scope.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach((el) => {
    const key = el.dataset.i18nAria;
    if (!key) return;
    const value = lookup(key);
    if (value !== undefined) el.setAttribute("aria-label", value);
  });
}

function persistLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* private mode / quota — language simply won't persist */
  }
}

function storedLang(): Lang | null {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(raw) ? raw : null;
  } catch {
    return null;
  }
}

function detectLang(): Lang {
  const stored = storedLang();
  if (stored) return stored;

  const nav = typeof navigator !== "undefined" ? navigator.language.toLowerCase() : "";
  if (nav.startsWith("th")) return "th";
  if (nav.startsWith("ja")) return "ja";
  if (nav.startsWith("yue") || nav.startsWith("zh-hk") || nav.startsWith("zh-mo")) return "yue";
  if (nav.startsWith("nan") || nav.startsWith("zh-min-nan")) return "nan";
  if (nav.startsWith("zh")) return "zh";
  return nav.startsWith("en") ? "en" : DEFAULT_LANG;
}

/** Switch language, load its dictionary, persist the choice and re-apply the DOM. */
export async function setLang(lang: string | Lang): Promise<void> {
  const next: Lang = isLang(lang) ? lang : DEFAULT_LANG;
  const dict = await loadDict(next);
  applyDict(next, dict);
  persistLang(next);

  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
    applyI18nDom(document);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<Lang>("melody:langchange", { detail: next }));
  }
}

/**
 * Bootstrap i18n: pick the requested / stored / browser language, load its dictionary
 * (falling back to the built-in essentials) and translate the current DOM.
 * Returns the active language so callers can render language pickers.
 */
export async function initI18n(lang?: string): Promise<Lang> {
  const next: Lang = isLang(lang) ? lang : detectLang();
  await setLang(next);
  return next;
}
