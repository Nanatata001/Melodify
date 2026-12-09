/**
 * Melody Studio v1.3 — Interactive Thai & International Tab Reading Guide.
 *
 * A self-contained DOM renderer for the "how to read a TAB" help surface. It
 * reuses the Apple-glass classes from `v13-glass.css` (`.card`, `.summary-list`,
 * `.mono`, `.badge`) and draws every musical example as a small inline SVG so
 * the guide stays crisp at any zoom without external assets.
 *
 * Public API:
 * - {@link renderTabGuideSection} — paint the whole guide into a container.
 * - {@link openTabGuideModal}     — paint into `#tabGuideBody` and open the
 *   surrounding modal/drawer (creating a accessible fallback modal if the host
 *   page does not provide one).
 *
 * Language follows `getLang()` from `./i18n` (or an explicit `opts.lang`), with
 * Thai and English dictionaries. Re-rendering on `melody:langchange` keeps an
 * open modal in sync with the language picker.
 */

import { getLang } from "./i18n";

export interface TabGuideOptions {
  /** Number of strings on the active instrument (3 = Phin, 6 = guitar). */
  strings?: number;
  /** Instrument display name shown in the guide header. */
  instrument?: string;
  /** Override the active language; anything other than "th" renders English. */
  lang?: string;
}

interface GuideRow {
  label: string;
  value: string;
}

interface GuideSection {
  title: string;
  body: string;
  rows: readonly GuideRow[];
}

interface GuideCopy {
  title: string;
  subtitle: string;
  guideBadge: string;
  activeStrings: string;
  viewing: string;
  phinTabCaption: string;
  guitarTabCaption: string;
  phinTuningCaption: string;
  guitarTuningCaption: string;
  close: string;
  sections: readonly GuideSection[];
}

const TH: GuideCopy = {
  title: "คู่มืออ่านแท็บและโน้ตไทย",
  subtitle: "เส้นแท็บ สัญลักษณ์ จังหวะ การตั้งสาย และไฟล์ส่งออก — อ่านจบในหน้าเดียว",
  guideBadge: "TAB GUIDE",
  activeStrings: "จำนวนสายที่ใช้",
  viewing: "กำลังดู",
  phinTabCaption: "พิณอีสาน · 3 สาย",
  guitarTabCaption: "กีตาร์ · 6 สาย",
  phinTuningCaption: "พิณอีสาน · สาย 1 → 3",
  guitarTuningCaption: "กีตาร์ · สาย 1 → 6",
  close: "ปิด",
  sections: [
    {
      title: "1 · วิธีอ่านเส้นแท็บ (TAB Staff)",
      body: "เส้นบนสุดคือสาย 1 — สายเสียงแหลมสุด เส้นล่างสุดคือสายเสียงต่ำสุด อ่านจากซ้ายไปขวาตามจังหวะ",
      rows: [
        { label: "0", value: "ดีดสายเปล่า (ไม่กดเฟรต)" },
        { label: "1–12", value: "กดสายที่ช่อง/เฟรตนั้น" },
        { label: "ตัวเลขเรียงแนวตั้ง", value: "ดีดพร้อมกันเป็นคอร์ด" },
        { label: "เส้น 3 / 6", value: "พิณอีสาน / กีตาร์" },
      ],
    },
    {
      title: "2 · โน้ตไทย (ด ร ม ฟ ซ ล ท) คู่กับแท็บ",
      body: "อ่านพยางค์โน้ตไทยเหนือเส้นแท็บ แล้วใช้จุดบนหรือจุดล่างปรับระดับเสียง",
      rows: [
        { label: "ดํ (จุดบน ํ)", value: "สูงขึ้น 1 อ็อกเทฟ" },
        { label: "ลฺ (จุดล่าง ฺ)", value: "ต่ำลง 1 อ็อกเทฟ" },
        { label: "-", value: "ลากเสียง / หยุด (ไม่ดีดสาย)" },
        { label: "ด ร ม ฟ ซ ล ท", value: "พยางค์พื้นฐานอ่านคู่กับแท็บ" },
      ],
    },
    {
      title: "3 · สัญลักษณ์เทคนิคสากลและพิณ",
      body: "ตัวย่อบอกวิธีดีดของโน้ต และยังคงอยู่ในไฟล์แท็บที่ส่งออก",
      rows: [
        { label: "H", value: "Hammer-on · ตีขึ้น" },
        { label: "P", value: "Pull-off · ดึงลง" },
        { label: "~", value: "Vibrato · สั่นสาย" },
        { label: "S /", value: "Slide · สไลด์ (เส้นเฉียงขึ้น = เสียงสูงขึ้น, ลง = ต่ำลง)" },
        { label: ">", value: "Accent · เน้นเสียง ดีดแรงกว่าโน้ตรอบข้าง" },
        { label: "└ 6 ┘", value: "Tuplet · โน้ต 3, 5, 6 หรือ 7 ตัวเฉลี่ยในหนึ่งจังหวะ (ลายพิณเร็ว)" },
        { label: "(h) (p) (s) (~)", value: "รูปที่ใช้ในไฟล์ข้อความและ Word" },
      ],
    },
    {
      title: "4 · จังหวะและห้องเพลง",
      body: "เส้นกั้นห้อง | แบ่งเพลงเป็นห้อง ก้านจังหวะและแถบเชื่อมอยู่ใต้เส้นแท็บ",
      rows: [
        { label: "|", value: "เส้นกั้นห้อง (Barline)" },
        { label: "♩ = 120", value: "จังหวะคงที่ 120 BPM" },
        { label: "Free-Time", value: "ไม่กำหนด BPM — ยืดหยุ่นตามความรู้สึก" },
        { label: "แถบเชื่อม (Beam)", value: "รวมก้านจังหวะหลายตัวในจังหวะเดียวกัน" },
      ],
    },
    {
      title: "5 · การตั้งสายมาตรฐาน",
      body: "ลำดับสายเขียนจากสาย 1 (เสียงสูงสุด) ไปหาสายเสียงต่ำสุด",
      rows: [
        { label: "พิณ Am", value: "E4 – A3 – E3" },
        { label: "พิณ Gm", value: "D4 – G3 – D3" },
        { label: "พิณ Em", value: "E4 – B3 – E3" },
        { label: "กีตาร์ Standard", value: "E4 – B3 – G3 – D3 – A2 – E2" },
      ],
    },
    {
      title: "6 · รูปแบบไฟล์ส่งออกสากล",
      body: "เลือกไฟล์ให้ตรงกับโปรแกรมปลายทาง",
      rows: [
        { label: ".musicxml", value: "MuseScore / Guitar Pro · แก้โน้ตต่อได้" },
        { label: ".docx", value: "Word · พิมพ์และแก้ข้อความ" },
        { label: "PDF A4", value: "พิมพ์ แจกจ่าย เก็บถาวร" },
        { label: ".wav", value: "เสียงจริงสำหรับฟังและซ้อม" },
        { label: ".mid", value: "MIDI นำเข้า DAW หรือแปลงเสียง" },
      ],
    },
  ],
};

const EN: GuideCopy = {
  title: "TAB & Thai Note Reading Guide",
  subtitle: "Strings, symbols, rhythm, tunings and export formats — all in one place",
  guideBadge: "TAB GUIDE",
  activeStrings: "Active strings",
  viewing: "Viewing",
  phinTabCaption: "Isan Phin · 3 strings",
  guitarTabCaption: "Guitar · 6 strings",
  phinTuningCaption: "Isan Phin · string 1 → 3",
  guitarTuningCaption: "Guitar · string 1 → 6",
  close: "Close",
  sections: [
    {
      title: "1 · Reading the TAB staff",
      body: "The top line is string 1 — the highest-pitched string. The bottom line is the lowest. Read left to right, in time.",
      rows: [
        { label: "0", value: "Open string (no fret pressed)" },
        { label: "1–12", value: "Press that fret" },
        { label: "Stacked numbers", value: "Plucked together as a chord" },
        { label: "3 / 6 lines", value: "Isan Phin / guitar" },
      ],
    },
    {
      title: "2 · Thai solfège (ด ร ม ฟ ซ ล ท) with TAB",
      body: "Read the Thai syllable above the TAB, then shift the octave with a dot above or below.",
      rows: [
        { label: "dot above (ํ)", value: "One octave higher" },
        { label: "dot below (ฺ)", value: "One octave lower" },
        { label: "-", value: "Sustain / rest (no pluck)" },
        { label: "ด ร ม ฟ ซ ล ท", value: "Base syllables read with the TAB" },
      ],
    },
    {
      title: "3 · Universal & Phin technique symbols",
      body: "Short symbols describe how a note is played and are kept in every exported TAB.",
      rows: [
        { label: "H", value: "Hammer-on" },
        { label: "P", value: "Pull-off" },
        { label: "~", value: "Vibrato" },
        { label: "S /", value: "Slide (line rises for a higher note, falls for a lower one)" },
        { label: ">", value: "Accent: pluck harder than the notes around it" },
        { label: "└ 6 ┘", value: "Tuplet: 3, 5, 6 or 7 notes spread evenly over one beat (fast phin runs)" },
        { label: "(h) (p) (s) (~)", value: "Bracketed form used in text/Word exports" },
      ],
    },
    {
      title: "4 · Rhythm & barlines",
      body: "The barline | splits the music into bars. Stems and beams sit below the TAB numbers.",
      rows: [
        { label: "|", value: "Barline" },
        { label: "♩ = 120", value: "Steady tempo, 120 BPM" },
        { label: "Free-Time", value: "No fixed BPM — play freely" },
        { label: "Beam", value: "Joins stems of notes in one beat" },
      ],
    },
    {
      title: "5 · Standard tunings",
      body: "Strings are listed from string 1 (highest) down to the lowest string.",
      rows: [
        { label: "Phin Am", value: "E4 – A3 – E3" },
        { label: "Phin Gm", value: "D4 – G3 – D3" },
        { label: "Phin Em", value: "E4 – B3 – E3" },
        { label: "Guitar Standard", value: "E4 – B3 – G3 – D3 – A2 – E2" },
      ],
    },
    {
      title: "6 · International export formats",
      body: "Pick the file that matches the program you will open it in.",
      rows: [
        { label: ".musicxml", value: "MuseScore / Guitar Pro · still editable" },
        { label: ".docx", value: "Word · print and edit text" },
        { label: "PDF A4", value: "Print, share and archive" },
        { label: ".wav", value: "Real audio for listening and practice" },
        { label: ".mid", value: "MIDI for a DAW or sound conversion" },
      ],
    },
  ],
};

// ------------------------------------------------------------------ helpers

const SVG_NS = "http://www.w3.org/2000/svg";
const STYLE_ID = "v13-tab-guide-style";
const MONOISH = /^[\x20-\x7E\u2010-\u2015]+$/; // ASCII symbols/numbers, incl. dashes

let stylesReady = false;
let langSyncReady = false;
let generatedModal: HTMLElement | null = null;
/** Options of the last opened guide, replayed on language change. */
let lastOptions: TabGuideOptions = {};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  children: readonly (Node | string)[] = [],
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  for (const child of children) node.append(child);
  return node;
}

function copyFor(lang?: string): GuideCopy {
  return lang === "th" || (!lang && getLang() === "th") ? TH : EN;
}

function ensureStyles(): void {
  if (stylesReady || document.getElementById(STYLE_ID)) {
    stylesReady = true;
    return;
  }
  const style = el("style");
  style.id = STYLE_ID;
  style.textContent = `
.tab-guide { display: flex; flex-direction: column; gap: 12px; }
.tg-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.tg-header h2 { margin: 0 0 3px; font-size: 17px; font-weight: 700; }
.tg-header p { margin: 0; font-size: 12.5px; color: var(--text-2); }
.tg-header-meta { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.tabguide-modal-body .card { padding: 14px; }
.tab-guide-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 980px) { .tab-guide-grid { grid-template-columns: 1fr; } }
.tg-card { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.tg-card h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 600; }
.tg-card > p { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--text-2); }
.tg-card .summary-list { margin-top: auto; }
.tg-row-label { color: var(--text-2); }
.tg-row-value { font-weight: 600; text-align: right; }
.tg-figure { background: rgba(10, 12, 18, 0.56); border: 1px solid var(--border); border-radius: 12px; padding: 9px 10px; }
.tg-fig-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 560px) { .tg-fig-grid { grid-template-columns: 1fr; } }
.tg-fig-item { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; padding: 4px; border-radius: 9px; border: 1px solid transparent; }
.tg-fig-item.is-active { border-color: var(--accent-border); background: var(--accent-soft); }
.tg-fig-cap { font-size: 11px; color: var(--text-3); text-align: center; }
.tg-fig-item.is-active .tg-fig-cap { color: var(--accent); font-weight: 600; }
.tg-svg { display: block; width: 100%; height: auto; max-height: 132px; overflow: visible; }
.tg-line { stroke: var(--text-3); stroke-width: 1; opacity: 0.78; }
.tg-bar { stroke: var(--accent); stroke-width: 1.6; opacity: 0.9; }
.tg-fret { fill: var(--accent); font-family: var(--font-mono); font-size: 11px; font-weight: 700; text-anchor: middle; paint-order: stroke; stroke: var(--bg-deep); stroke-width: 4px; stroke-linejoin: round; }
.tg-str { fill: var(--text-3); font-family: var(--font-mono); font-size: 9px; text-anchor: end; }
.tg-str.tg-mid { text-anchor: middle; }
.tg-str.tg-acc { fill: var(--accent); }
.tg-str.tg-lg { font-size: 10px; }
.tg-idx { fill: var(--text-3); font-family: var(--font-mono); font-size: 8.5px; text-anchor: middle; }
.tg-note { fill: var(--text); font-family: var(--font-sans); font-size: 15px; font-weight: 600; text-anchor: middle; }
.tg-dot { fill: var(--accent); }
.tg-arc { fill: none; stroke: var(--accent); stroke-width: 1.5; }
.tg-stem { stroke: var(--text-2); stroke-width: 1.4; }
.tg-beam { stroke: var(--text-2); stroke-width: 3.5; stroke-linecap: round; }
.badge.tg-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 7px; border-radius: var(--radius-pill); background: var(--accent-soft); border: 1px solid var(--accent-border); color: var(--accent); font-family: var(--font-mono); font-size: 11px; font-weight: 700; letter-spacing: 0.02em; white-space: nowrap; flex-shrink: 0; }
.tabguide-modal-body { min-height: 0; }
.tabguide-modal-body .tab-guide .card { background: rgba(255, 255, 255, 0.035); }
`;
  document.head.append(style);
  stylesReady = true;
}

function ensureLangSync(): void {
  if (langSyncReady) return;
  langSyncReady = true;
  window.addEventListener("melody:langchange", () => {
    // Works for both the fallback modal and the host #tabGuideModal, which is
    // static markup in index.html.
    const body = document.querySelector<HTMLElement>("#tabGuideBody");
    if (!body) return;
    const modal = body.closest<HTMLElement>(".modal-backdrop");
    if (modal && (modal.classList.contains("hidden") || modal.hidden)) return;
    renderTabGuideSection(body, lastOptions);
  });
}

// ------------------------------------------------------------ SVG examples

/** A TAB staff: numbered fret positions on `count` horizontal strings. */
function tabFigure(caption: string, count: number, columns: readonly (readonly string[])[], active: boolean): HTMLElement {
  const top = 11;
  const step = 13;
  const height = top * 2 + (count - 1) * step;
  const staff = svg("svg", { viewBox: `0 0 222 ${height}`, class: "tg-svg", role: "img", "aria-label": caption });

  for (let i = 0; i < count; i++) {
    const y = top + i * step;
    staff.append(svg("line", { x1: 30, y1: y, x2: 214, y2: y, class: "tg-line" }));
    staff.append(svg("text", { x: 25, y: y + 3.3, class: "tg-str" }, [String(i + 1)]));
    columns.forEach((column, c) => {
      const fret = column[i];
      if (fret) staff.append(svg("text", { x: 56 + c * 40, y: y + 3.8, class: "tg-fret" }, [fret]));
    });
  }
  // barlines every two columns
  for (let c = 1; c * 2 < columns.length; c++) {
    const x = 36 + c * 40;
    staff.append(svg("line", { x1: x, y1: top - 3, x2: x, y2: height - top + 3, class: "tg-bar" }));
  }

  const item = el("div", `tg-fig-item${active ? " is-active" : ""}`);
  item.append(staff, el("div", "tg-fig-cap", caption));
  return item;
}

/** Tuning diagram: open-string note names beside `names.length` strings. */
function tuningFigure(caption: string, names: readonly string[], active: boolean): HTMLElement {
  const top = 11;
  const step = 13;
  const height = top * 2 + (names.length - 1) * step;
  const staff = svg("svg", { viewBox: `0 0 222 ${height}`, class: "tg-svg", role: "img", "aria-label": caption });

  names.forEach((name, i) => {
    const y = top + i * step;
    staff.append(svg("line", { x1: 62, y1: y, x2: 214, y2: y, class: "tg-line" }));
    staff.append(svg("text", { x: 13, y: y + 3.3, class: "tg-idx" }, [String(i + 1)]));
    staff.append(svg("text", { x: 57, y: y + 3.3, class: "tg-str" }, [name]));
  });

  const item = el("div", `tg-fig-item${active ? " is-active" : ""}`);
  item.append(staff, el("div", "tg-fig-cap", caption));
  return item;
}

/** Thai solfège with octave dots and a sustain dash. */
function thaiNoteFigure(): HTMLElement {
  const fig = el("div", "tg-figure");
  const s = svg("svg", { viewBox: "0 0 250 66", class: "tg-svg", role: "img", "aria-label": "ด · ดํ · ลฺ · -" });
  s.append(svg("line", { x1: 14, y1: 34, x2: 236, y2: 34, class: "tg-line" }));

  const xs = [40, 105, 165, 220];
  s.append(svg("text", { x: xs[0], y: 41, class: "tg-note" }, ["ด"]));
  s.append(svg("text", { x: xs[1], y: 41, class: "tg-note" }, ["ด"]));
  s.append(svg("circle", { cx: xs[1], cy: 22, r: 2.6, class: "tg-dot" }));
  s.append(svg("text", { x: xs[2], y: 41, class: "tg-note" }, ["ล"]));
  s.append(svg("circle", { cx: xs[2], cy: 51, r: 2.6, class: "tg-dot" }));
  s.append(svg("line", { x1: xs[3] - 12, y1: 33, x2: xs[3] + 12, y2: 33, class: "tg-beam" }));

  s.append(svg("text", { x: xs[0], y: 60, class: "tg-str tg-mid" }, ["ด"]));
  s.append(svg("text", { x: xs[1], y: 60, class: "tg-str tg-mid" }, ["ดํ"]));
  s.append(svg("text", { x: xs[2], y: 60, class: "tg-str tg-mid" }, ["ลฺ"]));
  s.append(svg("text", { x: xs[3], y: 60, class: "tg-str tg-mid" }, ["-"]));
  fig.append(s);
  return fig;
}

/** Hammer-on / pull-off arcs and a vibrato wave under a fret number. */
function techniqueFigure(): HTMLElement {
  const fig = el("div", "tg-figure");
  const s = svg("svg", { viewBox: "0 0 264 78", class: "tg-svg", role: "img", "aria-label": "H · P · ~" });
  const panels = [8, 96, 184];

  panels.forEach((x, i) => {
    s.append(svg("line", { x1: x + 4, y1: 30, x2: x + 68, y2: 30, class: "tg-line" }));
    s.append(svg("text", { x: x + 22, y: 34, class: "tg-fret" }, [i === 2 ? "7" : "0"]));
    const label = ["H", "P", "~"][i];
    s.append(svg("text", { x: x + 48, y: 14, class: "tg-str tg-mid tg-acc" }, [label]));
    s.append(svg("text", { x: x + 56, y: 34, class: "tg-fret" }, [i === 0 ? "2" : i === 1 ? "0" : "7"]));
  });
  s.append(svg("path", { d: "M 30 24 Q 44 6 58 24", class: "tg-arc" }));
  s.append(svg("path", { d: "M 152 24 Q 138 6 124 24", class: "tg-arc" }));
  s.append(svg("path", { d: "M 212 46 q 5 -6 10 0 t 10 0 t 10 0", class: "tg-arc" }));
  fig.append(s);
  return fig;
}

/** Barline plus downward stems joined by beams below the TAB line. */
function rhythmFigure(): HTMLElement {
  const fig = el("div", "tg-figure");
  const s = svg("svg", { viewBox: "0 0 264 82", class: "tg-svg", role: "img", "aria-label": "| beams ♩ = 120" });
  s.append(svg("line", { x1: 12, y1: 22, x2: 252, y2: 22, class: "tg-line" }));
  s.append(svg("line", { x1: 132, y1: 8, x2: 132, y2: 36, class: "tg-bar" }));

  const xs = [48, 96, 176, 224];
  ["0", "2", "0", "3"].forEach((fret, i) => {
    s.append(svg("text", { x: xs[i], y: 26, class: "tg-fret" }, [fret]));
    s.append(svg("line", { x1: xs[i], y1: 28, x2: xs[i], y2: 60, class: "tg-stem" }));
  });
  s.append(svg("line", { x1: xs[0], y1: 60, x2: xs[1], y2: 60, class: "tg-beam" }));
  s.append(svg("line", { x1: xs[2], y1: 60, x2: xs[3], y2: 60, class: "tg-beam" }));
  s.append(svg("text", { x: 132, y: 76, class: "tg-str tg-mid tg-lg" }, ["♩ = 120 · |"]));
  fig.append(s);
  return fig;
}

function figureFor(index: number, copy: GuideCopy, strings: number | null): HTMLElement | null {
  if (index === 0) {
    const grid = el("div", "tg-figure tg-fig-grid");
    const phin = tabFigure(copy.phinTabCaption, 3, [["0", "", ""], ["", "2", ""], ["", "3", "0"], ["0", "0", "0"]], strings === 3);
    const guitar = tabFigure(copy.guitarTabCaption, 6, [
      ["", "", "", "", "", "0"],
      ["1", "", "", "", "", ""],
      ["", "", "", "", "", "0"],
      ["0", "0", "0", "0", "0", "0"],
    ], strings === 6);
    grid.append(...(strings === 6 ? [guitar, phin] : [phin, guitar]));
    return grid;
  }
  if (index === 1) return thaiNoteFigure();
  if (index === 2) return techniqueFigure();
  if (index === 3) return rhythmFigure();
  if (index === 4) {
    const grid = el("div", "tg-figure tg-fig-grid");
    const phin = tuningFigure(copy.phinTuningCaption, ["E4", "A3", "E3"], strings === 3);
    const guitar = tuningFigure(copy.guitarTuningCaption, ["E4", "B3", "G3", "D3", "A2", "E2"], strings === 6);
    grid.append(...(strings === 6 ? [guitar, phin] : [phin, guitar]));
    return grid;
  }
  return null;
}

// ---------------------------------------------------------------- rendering

/** Paint the full guide (six illustrated cards) into `container`. */
export function renderTabGuideSection(container: HTMLElement, opts: TabGuideOptions = {}): void {
  ensureStyles();
  const copy = copyFor(opts.lang);
  const strings = typeof opts.strings === "number" && Number.isFinite(opts.strings) ? Math.max(1, Math.round(opts.strings)) : null;

  const root = el("section", "tab-guide");
  const header = el("div", "card tg-header");
  const headText = el("div");
  headText.append(el("h2", "", copy.title), el("p", "", copy.subtitle));
  const meta = el("div", "tg-header-meta");
  if (opts.instrument) meta.append(el("span", "badge tg-badge", `${copy.viewing}: ${opts.instrument}`));
  meta.append(el("span", "badge tg-badge", copy.guideBadge));
  header.append(headText, meta);

  const grid = el("div", "tab-guide-grid");
  copy.sections.forEach((section, index) => {
    const card = el("article", "card tg-card");
    const heading = el("h3");
    heading.append(el("span", "badge tg-badge", String(index + 1).padStart(2, "0")), document.createTextNode(section.title));
    const rows = [...section.rows];
    if (index === 0 && strings !== null) rows.push({ label: copy.activeStrings, value: String(strings) });

    const list = el("div", "summary-list");
    rows.forEach((row) => {
      const line = el("div", "summary-row");
      line.append(el("span", `tg-row-label${MONOISH.test(row.label) ? " mono" : ""}`, row.label));
      line.append(el("span", `tg-row-value${MONOISH.test(row.value) ? " mono" : ""}`, row.value));
      list.append(line);
    });

    card.append(heading, el("p", "", section.body));
    const figure = figureFor(index, copy, strings);
    if (figure) card.append(figure);
    card.append(list);
    grid.append(card);
  });

  root.append(header, grid);
  container.replaceChildren(root);
}

/** Build the self-contained fallback modal used when the host has none. */
function buildModal(): HTMLElement {
  const copy = copyFor();
  const backdrop = el("div", "modal-backdrop tabguide-modal");
  const card = el("div", "modal-card modal-lg");
  const head = el("div", "modal-head");
  const headText = el("div");
  headText.append(el("h2", "", copy.title), el("p", "", copy.subtitle));
  const closeX = el("button", "btn btn-ghost btn-sm", "✕");
  closeX.type = "button";
  closeX.setAttribute("aria-label", copy.close);
  head.append(headText, closeX);

  const body = el("div", "tabguide-modal-body");
  body.id = "tabGuideBody";

  const foot = el("div", "modal-foot");
  const done = el("button", "btn btn-primary", copy.close);
  done.type = "button";
  foot.append(done);
  card.append(head, body, foot);
  backdrop.append(card);

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") hide();
  };
  const hide = () => {
    backdrop.classList.add("hidden");
    document.removeEventListener("keydown", onKey);
  };
  closeX.addEventListener("click", hide);
  done.addEventListener("click", hide);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) hide();
  });
  document.addEventListener("keydown", onKey);
  return backdrop;
}

/**
 * Populate `#tabGuideBody` and reveal the surrounding modal/drawer. If the
 * host page has no such node, an accessible glass modal is created once and
 * reused on later calls.
 */
export function openTabGuideModal(opts: TabGuideOptions = {}): void {
  ensureStyles();
  ensureLangSync();
  lastOptions = { ...opts };

  let body = document.querySelector<HTMLElement>("#tabGuideBody");
  let backdrop = body?.closest<HTMLElement>(".modal-backdrop") ?? null;

  if (!body || !backdrop) {
    if (generatedModal?.isConnected) {
      backdrop = generatedModal;
      body = generatedModal.querySelector<HTMLElement>("#tabGuideBody");
    } else {
      backdrop = buildModal();
      body = backdrop.querySelector<HTMLElement>("#tabGuideBody");
      document.body.append(backdrop);
      generatedModal = backdrop;
    }
  }
  if (!body || !backdrop) return;

  renderTabGuideSection(body);
  backdrop.hidden = false;
  backdrop.classList.remove("hidden");
  backdrop.style.display = "";
  backdrop.querySelector<HTMLElement>(".modal-card")?.scrollTo({ top: 0 });
}
