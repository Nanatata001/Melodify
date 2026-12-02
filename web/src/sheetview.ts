/** Render a NoteMapper Sheet as Thai notation: 4 bars per row, dots for octaves, string/fret or tab under notes. */
import type { MappedNote, Sheet } from "./notemapper/mapper";

const UNSURE = 0.35;
export const LEGATO_UNSURE = 0.5;

/** How string/fret positions are shown under each note. */
export type PosMode = "none" | "text" | "tab";

export interface RenderOptions {
  pos: PosMode;
  strings: number; // number of strings on the instrument (tab lines)
  selected?: number | null;
  print?: boolean; // export: no review markers, no selection
}

export function isUnsure(n: MappedNote) {
  return n.confidence < UNSURE;
}

/** True when an AI-guessed legato tag has low confidence and awaits user confirmation. */
export function isLegatoUnsure(n: MappedNote): boolean {
  return Boolean(n.tag && n.legatoSource !== "user" && typeof n.legatoConfidence === "number" && n.legatoConfidence < LEGATO_UNSURE);
}

/** The single strongest flag, used where only one colour fits (note lane). */
export function noteFlag(n: MappedNote): "" | "unsure" | "offscale" {
  if (isUnsure(n) || isLegatoUnsure(n)) return "unsure";
  if (!n.inScale) return "offscale";
  return "";
}

/** Notes worth a second listen: low confidence, uncertain legato tag, or outside the lai's scale. */
export function needsReview(n: MappedNote) {
  return isUnsure(n) || !n.inScale || isLegatoUnsure(n);
}

function span(cls: string, text = "") {
  const s = document.createElement("span");
  s.className = cls;
  s.textContent = text;
  return s;
}

function tabEl(strings: number, n: MappedNote | null): HTMLElement {
  const t = span("tab");
  for (let s = 1; s <= strings; s++) {
    const row = span("s");
    if (n && n.string === s) row.appendChild(span("f", String(n.fret)));
    t.appendChild(row);
  }
  if (n && n.string === null) t.appendChild(span("nopos", "×"));
  return t;
}

export function octaveDots(octave: number): [string, string] {
  return [octave > 0 ? "•".repeat(octave) : "", octave < 0 ? "•".repeat(-octave) : ""];
}

function noteEl(n: MappedNote, o: RenderOptions): HTMLElement {
  const el = span("n");
  if (!o.print) {
    if (isUnsure(n)) el.classList.add("unsure");
    if (!n.inScale) el.classList.add("offscale");
  }
  el.dataset.i = String(n.index);
  const [up, down] = octaveDots(n.octave);
  const pos = n.string ? `สาย ${n.string} ช่อง ${n.fret}` : "เล่นบนเครื่องนี้ไม่ได้";
  const flags = [isUnsure(n) ? "ไม่แน่ใจ" : "", n.inScale ? "" : "นอกบันไดเสียง"].filter(Boolean).join(" · ");
  el.title = `${n.text} · ${pos} · ${(n.start_ms / 1000).toFixed(2)} วิ · มั่นใจ ${(n.confidence * 100).toFixed(0)}%${flags ? ` · ${flags}` : ""}`;
  el.append(span("up", up), span("syl", n.syllable), span("down", down), span("tag", n.tag ? `(${n.tag})` : ""));
  if (o.pos === "text") el.appendChild(span("pos", n.string ? `${n.string}/${n.fret}` : "×"));
  if (o.pos === "tab") el.appendChild(tabEl(o.strings, n));
  if (!o.print && isUnsure(n)) el.appendChild(span("badge", "?"));
  return el;
}

/** A held/empty beat. Same column structure as a note so tab lines stay continuous. */
function restEl(o: RenderOptions): HTMLElement {
  const el = span("n rest");
  el.append(span("up"), span("syl", "-"), span("down"), span("tag"));
  if (o.pos === "text") el.appendChild(span("pos"));
  if (o.pos === "tab") el.appendChild(tabEl(o.strings, null));
  return el;
}

export function renderSheet(root: HTMLElement, sheet: Sheet, o: RenderOptions) {
  root.replaceChildren();
  root.classList.toggle("free", !sheet.bars);
  root.classList.toggle("tabmode", o.pos === "tab");
  if (sheet.bars) {
    for (const bar of sheet.bars) {
      const b = document.createElement("div");
      b.className = "bar";
      for (const cell of bar.cells) {
        const c = document.createElement("div");
        c.className = "cell";
        c.style.flexGrow = String(Math.max(1, cell.notes.length)); // busy beats get more room
        if (cell.notes.length === 0) c.appendChild(restEl(o));
        for (const i of cell.notes) c.appendChild(noteEl(sheet.notes[i], o));
        b.appendChild(c);
      }
      root.appendChild(b);
    }
  } else {
    for (const line of sheet.lines ?? []) {
      const l = document.createElement("div");
      l.className = "line";
      for (const i of line) l.appendChild(noteEl(sheet.notes[i], o));
      root.appendChild(l);
    }
  }
  if (!o.print && o.selected != null) root.querySelector(`.n[data-i="${o.selected}"]`)?.classList.add("sel");
}

export function markPlaying(root: HTMLElement, index: number | null) {
  root.querySelectorAll(".n.playing").forEach((e) => e.classList.remove("playing"));
  if (index !== null) root.querySelector(`.n[data-i="${index}"]`)?.classList.add("playing");
}
