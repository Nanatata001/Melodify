/** Inspector sheet content for the selected note: name, octave, technique, add/delete, string/fret + timing (folded). */
import type { LegatoMarker } from "./events";
import { SOLFEGE, type MappedNote, type Sheet } from "./notemapper/mapper";
import { mod12, midiToName } from "./notemapper/pitch";
import { openStrings, positionsOf, solfegeMidi } from "./notemapper/positions";
import type { InstrumentProfile } from "./notemapper/profile";
import { icon, type IconName } from "./icons";
import { isLegatoUnsure, isUnsure, octaveDots } from "./sheetview";

export interface InspectorActions {
  pitch(midi: number): void;
  position(stringNo: number, midi: number): void;
  string(stringNo: number | null): void;
  tag(tag: LegatoMarker): void;
  /** Toggle the accent mark (>). If absent the button is hidden. */
  accent?: (on: boolean) => void;
  nudge(ms: number): void;
  remove(): void;
  play(): void;
  step(delta: number): void;
  /** Add a note right after this one (a pluck the transcription missed). */
  insertAfter(): void;
  /** Close the sheet. If absent the X button is hidden. */
  close?: () => void;
}

export interface InspectorContext {
  note: MappedNote;
  hint: number | null; // string forced by the user, if any
  total: number;
  sheet: Sheet;
  profile: InstrumentProfile;
  tuning: string;
  act: InspectorActions;
}

const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const NAMES = ["ด", "ร", "ม", "ฟ", "ซ", "ล", "ท"];
const TAGS: [LegatoMarker, string, string][] = [
  [null, "ไม่มี", ""],
  ["h", "h ตีขึ้น", "H"],
  ["p", "p ดึงลง", "P"],
  ["s", "s สไลด์", ""],
];

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function btn(text: string, onClick: () => void, opts: { title?: string; active?: boolean; disabled?: boolean; cls?: string; icon?: IconName; iconAfter?: boolean } = {}) {
  const b = h("button", opts.cls ?? "");
  const t = h("span", "", text);
  if (opts.icon) b.append(...(opts.iconAfter ? [t, icon(opts.icon)] : [icon(opts.icon), t]));
  else b.append(t);
  if (!text) t.remove();
  if (opts.title && !text) b.setAttribute("aria-label", opts.title);
  b.type = "button";
  if (opts.title) b.title = opts.title;
  if (opts.active) {
    b.classList.add("on");
    b.setAttribute("aria-pressed", "true");
  }
  if (opts.disabled) b.disabled = true;
  b.onclick = onClick;
  return b;
}

function row(label: string, child: HTMLElement) {
  const r = h("div", "irow");
  r.append(h("span", "ilabel", label), child);
  return r;
}

function section(label: string, child: HTMLElement) {
  const s = h("section", "isec");
  s.append(h("div", "ilabel", label), child);
  return s;
}

/** A syllable with octave dots stacked above/below, as in the sheet. */
function glyph(degree: number, octave: number, cls = "glyph") {
  const g = h("span", cls);
  const [up, down] = octaveDots(octave);
  g.append(h("span", "up", up), h("span", "syl", SOLFEGE[degree]), h("span", "down", down));
  return g;
}

let moreOpen = false; // string/fret/timing section, kept open across notes once opened

export function renderInspector(root: HTMLElement, c: InspectorContext | null) {
  root.replaceChildren();
  if (!c) return;
  const { note: n, sheet, profile, tuning, act } = c;
  const { doMidi } = sheet;

  // --- header: current note, position, navigation
  const head = h("div", "ihead");
  const info = h("div", "iinfo");
  const meta = h("div", "imeta");
  meta.append(
    h("div", "iline", `ตัวที่ ${n.index + 1}/${c.total} · ${(n.start_ms / 1000).toFixed(1)} วิ`),
    h("div", "muted small", n.string ? `สาย ${n.string} ช่อง ${n.fret}${c.hint ? " (ล็อกสายไว้)" : ""}` : "ไม่มีตำแหน่งบนเครื่องนี้ (สูงหรือต่ำเกิน)"),
  );
  const flags = h("div", "iflags");
  if (isUnsure(n)) flags.appendChild(h("span", "flag unsure", `ไม่แน่ใจ ${(n.confidence * 100).toFixed(0)}%`));
  if (isLegatoUnsure(n)) flags.appendChild(h("span", "flag unsure", `เทคนิค ${n.tag?.toUpperCase()} (AI เดา · ควรตรวจ)`));
  if (!n.inScale) flags.appendChild(h("span", "flag offscale", "นอกบันไดเสียงของลาย"));
  if (flags.childElementCount) meta.appendChild(flags);
  info.append(glyph(n.degree, n.octave, "glyph big"), meta);
  const nav = h("div", "inav");
  nav.append(
    btn("", () => act.step(-1), { title: "โน้ตก่อนหน้า (←)", cls: "icon", icon: "left" }),
    btn("", () => act.play(), { title: "ฟังโน้ตนี้ (Enter)", cls: "icon play", icon: "play" }),
    btn("", () => act.step(1), { title: "โน้ตถัดไป (→)", cls: "icon", icon: "right" }),
  );
  if (act.close) nav.appendChild(btn("", () => act.close!(), { title: "ปิด (Esc)", cls: "icon close", icon: "x" }));
  head.append(info, nav);
  root.appendChild(head);

  // --- which note: 7 names + sharp/flat
  const isSharp = !NATURAL.includes(n.degree);
  const base = isSharp ? n.degree - 1 : n.degree;
  const names = h("div", "inames");
  NATURAL.forEach((deg, k) => {
    names.appendChild(
      btn(NAMES[k], () => act.pitch(solfegeMidi(doMidi, deg, n.octave)), {
        active: deg === base,
        cls: "name",
        title: `เปลี่ยนเป็น ${NAMES[k]} อ็อกเทฟเดิม`,
      }),
    );
  });
  const acc = h("div", "iacc");
  acc.append(
    btn("♯", () => act.pitch(n.midi + 1), { active: isSharp, cls: "acc", title: "สูงขึ้นครึ่งเสียง (↑)" }),
    btn("♭", () => act.pitch(n.midi - 1), { cls: "acc", title: "ต่ำลงครึ่งเสียง (↓)" }),
  );
  const nameBox = section("เป็นโน้ตตัวไหน", names);
  nameBox.appendChild(acc);
  root.appendChild(nameBox);

  // --- octave: pick by the resulting glyph
  const oct = h("div", "iseg octave");
  oct.setAttribute("role", "group");
  oct.setAttribute("aria-label", "อ็อกเทฟ");
  for (const d of [-1, 0, 1]) {
    const m = n.midi + 12 * d;
    const b = h("button", "seg");
    b.type = "button";
    b.append(glyph(n.degree, n.octave + d, "glyph mid"), h("span", "small", d < 0 ? "ต่ำลง" : d > 0 ? "สูงขึ้น" : "ตอนนี้"));
    b.title = d < 0 ? "ต่ำลงหนึ่งอ็อกเทฟ (Shift+↓)" : d > 0 ? "สูงขึ้นหนึ่งอ็อกเทฟ (Shift+↑)" : "อ็อกเทฟปัจจุบัน";
    b.setAttribute("aria-pressed", String(d === 0));
    if (d === 0) b.classList.add("on");
    if (d !== 0 && (m < 21 || m > 108)) b.disabled = true;
    b.onclick = () => {
      if (d !== 0) act.pitch(m);
    };
    oct.appendChild(b);
  }
  root.appendChild(section("อ็อกเทฟ", oct));

  // --- technique
  const tags = h("div", "iseg tech");
  tags.setAttribute("role", "group");
  tags.setAttribute("aria-label", "เทคนิค");
  for (const [t, label, key] of TAGS) {
    tags.appendChild(btn(label, () => act.tag(t), { active: n.tag === t, cls: "seg", title: key ? `ปุ่ม ${key}` : t ? label : "ไม่มีเทคนิค" }));
  }
  if (act.accent) {
    const on = !!n.accent;
    tags.appendChild(btn("> เน้น", () => act.accent!(!on), { active: on, cls: "seg", title: "เน้นเสียง (Accent)" }));
  }
  const techSec = section("เทคนิค", tags);
  if (isLegatoUnsure(n)) {
    const status = h("div", "iflags");
    status.appendChild(btn(`ยืนยัน ${n.tag?.toUpperCase()} นี้`, () => act.tag(n.tag), { cls: "small" }));
    techSec.appendChild(status);
  } else if (n.tag && n.legatoSource === "user") {
    const status = h("div", "iflags");
    status.appendChild(h("span", "muted small", "ยืนยันแล้ว"));
    techSec.appendChild(status);
  }
  root.appendChild(techSec);

  // --- add / delete
  const acts = h("div", "iacts");
  acts.append(
    btn("เพิ่มโน้ตต่อจากนี้", () => act.insertAfter(), { title: "เพิ่มโน้ตที่ขาดต่อจากตัวนี้", icon: "plus" }),
    btn("ลบ", () => act.remove(), { title: "ลบโน้ตนี้ (Delete)", cls: "danger", icon: "trash" }),
  );
  root.appendChild(acts);

  // --- string: keep pitch, move to another string
  const open = openStrings(profile, tuning);
  const here = positionsOf(profile, tuning, n.midi);
  const strs = h("div", "chips");
  strs.appendChild(btn("เลือกให้", () => act.string(null), { active: !c.hint, title: "ให้โปรแกรมเลือกสายที่เล่นง่าย (0)" }));
  open.forEach((_, i) => {
    const s = i + 1;
    const p = here.find((q) => q.string === s);
    strs.appendChild(
      btn(p ? `สาย ${s} · ช่อง ${p.fret}` : `สาย ${s} · ไม่ถึง`, () => act.string(s), {
        active: c.hint === s,
        disabled: !p,
        title: p ? `ล็อกโน้ตนี้ไว้ที่สาย ${s} (${s})` : `เสียงนี้เล่นบนสาย ${s} ไม่ได้`,
      }),
    );
  });
  const more = h("details", "imore");
  more.open = moreOpen;
  more.ontoggle = () => (moreOpen = more.open);
  more.appendChild(h("summary", "", `สายและช่อง${n.string ? ` (ตอนนี้: สาย ${n.string} ช่อง ${n.fret})` : ""} · เวลา`));
  root.appendChild(more);
  more.appendChild(row("สาย", strs));

  // --- fretboard: tap a cell = play that string/fret (pitch follows the tuning)
  const scale = new Set(sheet.scale);
  const fb = h("div", "fretboard");
  fb.setAttribute("role", "grid");
  fb.setAttribute("aria-label", "คอเครื่อง แตะช่องเพื่อย้ายโน้ตไปตำแหน่งนั้น");
  const header = h("div", "frow head");
  header.appendChild(h("span", "slabel", "ช่อง"));
  for (let f = 0; f <= profile.max_fret; f++) header.appendChild(h("span", "fnum", String(f)));
  fb.appendChild(header);
  open.forEach((o, i) => {
    const s = i + 1;
    const r = h("div", "frow");
    r.appendChild(h("span", "slabel", `สาย ${s}`));
    for (let f = 0; f <= profile.max_fret; f++) {
      const m = o + f;
      const rel = m - doMidi;
      const cell = h("button", "fcell");
      cell.type = "button";
      cell.appendChild(glyph(mod12(rel), Math.floor(rel / 12), "glyph tiny"));
      if (!scale.has(mod12(m))) cell.classList.add("out");
      if (n.string === s && n.fret === f) {
        cell.classList.add("cur");
        cell.setAttribute("aria-current", "true");
      } else if (m === n.midi) cell.classList.add("same");
      cell.title = `สาย ${s} ช่อง ${f} = ${SOLFEGE[mod12(rel)]} (${midiToName(m)})`;
      cell.onclick = () => act.position(s, m);
      r.appendChild(cell);
    }
    fb.appendChild(r);
  });
  const fbWrap = h("div", "fbwrap");
  fbWrap.appendChild(fb);
  more.appendChild(row("ช่อง", fbWrap));
  more.appendChild(h("p", "muted small fbhelp", "แตะช่องบนคอเพื่อย้ายโน้ตไปตำแหน่งนั้น เสียงจะเปลี่ยนตามการตั้งสาย · กรอบเส้นประ = เสียงเดียวกันบนสายอื่น · สีจาง = นอกบันไดเสียง"));
  const centre = () => {
    const cur = fb.querySelector<HTMLElement>(".fcell.cur") ?? fb.querySelector<HTMLElement>(".fcell.same");
    if (cur && more.open) fbWrap.scrollLeft = Math.max(0, cur.offsetLeft - fbWrap.clientWidth / 2);
  };
  requestAnimationFrame(centre);
  more.addEventListener("toggle", centre);

  // --- timing
  const time = h("div", "chips");
  time.append(
    btn("20 ms", () => act.nudge(-20), { title: "เลื่อนโน้ตให้เร็วขึ้น 20 ms ([)", icon: "left" }),
    h("span", "octval", `เริ่ม ${(n.start_ms / 1000).toFixed(2)} วิ`),
    btn("20 ms", () => act.nudge(20), { title: "เลื่อนโน้ตให้ช้าลง 20 ms (])", icon: "right", iconAfter: true }),
  );
  more.appendChild(row("เวลา", time));
}
