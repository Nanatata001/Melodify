/**
 * Document-style sheet: Thai solfege above a TAB staff, bar numbers, rhythm stems and beams below,
 * like a printed tab book page. One SVG per system (row of bars), coloured with currentColor and CSS
 * variables so it follows the light/dark theme on screen and prints black on white.
 */
import type { MappedNote, Sheet } from "./notemapper/mapper";
import { barRows, barSlots } from "./export";
import { isLegatoUnsure, isUnsure } from "./sheetview";
import { vibratoEnabled } from "./settings";
import { monotoneAnchors, playheadX, type Anchor } from "./timing";

const NS = "http://www.w3.org/2000/svg";
export const VIEW_W = 1000;
const LABEL_W = 32; // room for the instrument label left of the first staff
const MAX_SLOTS = 28; // more columns than this per row and Thai syllables collide
const SLOTS_PER_BAR = 4; // a full bar of 4 beats keeps this column width
const MIN_SLOTS_FREE = 14;

export interface TabSheetOptions {
  strings: number;
  tabOnly?: boolean;
  staff: boolean; // false = solfege only (no string/fret)
  print?: boolean; // no review colours, no selection
  selected?: number | null;
  barsPerRow?: number; // timed sheets: bars per row (default: barRows grouping)
  notesPerRow?: number; // Free-Time: max notes per row (default: one row per phrase)
  viewWidth?: number; // viewBox width in CSS px (default VIEW_W) so 1 unit = 1px on the page
  stringNames?: string[];
  firstRowLabel?: string; // small instrument label left of the first staff, like "el.g."
  vibrato?: boolean; // show the experimental "~" line (default: the saved setting, on)
}

export interface TabLayout {
  barsPerRow?: number;
  notesPerRow?: number;
}

/** Notes whose onsets differ by at most this share one x column, stacked on their own string lines. */
export const SIMULTANEOUS_MS = 40;

type Slot =
  // k/of: column index and column count inside the beat; col: x column in the row; stack/stackOf: position among
  // the notes plucked together in that column
  | { kind: "note"; note: MappedNote; beat: number; k: number; of: number; col: number; stack: number; stackOf: number }
  | { kind: "rest"; beat: number; col: number };

interface Row {
  slots: Slot[];
  bars: { at: number; number: number }[]; // slot index where each bar starts, and its number
  firstBar: number; // 0-based index of the first bar (timed), else -1
  firstNote: number; // index of the first note in the row
  startMs: number;
  endMs: number;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Group bars into rows of exactly `per` bars, fewer only when a row would exceed the slot cap. */
function groupBars(sheet: Sheet, per: number): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let slots = 0;
  (sheet.bars ?? []).forEach((_, b) => {
    const n = barSlots(sheet, b);
    if (cur.length && (cur.length >= per || slots + n > MAX_SLOTS)) {
      rows.push(cur);
      cur = [];
      slots = 0;
    }
    cur.push(b);
    slots += n;
  });
  if (cur.length) rows.push(cur);
  return rows;
}

/** Notes (in start order) as slots; onsets within SIMULTANEOUS_MS of a column's first note share that column. */
function noteSlots(notes: MappedNote[], beat: number, col0: number): { slots: Slot[]; cols: number } {
  const colOf: number[] = [];
  const stackIdx: number[] = [];
  let first = -1;
  notes.forEach((n, i) => {
    if (i === 0 || n.start_ms - notes[first].start_ms > SIMULTANEOUS_MS) {
      first = i;
      colOf.push(colOf.length ? colOf[colOf.length - 1] + 1 : 0);
      stackIdx.push(0);
    } else {
      colOf.push(colOf[i - 1]);
      stackIdx.push(stackIdx[i - 1] + 1);
    }
  });
  const cols = colOf.length ? colOf[colOf.length - 1] + 1 : 0;
  const slots = notes.map<Slot>((note, i) => ({
    kind: "note",
    note,
    beat,
    k: colOf[i],
    of: cols,
    col: col0 + colOf[i],
    stack: stackIdx[i],
    stackOf: colOf.filter((c) => c === colOf[i]).length,
  }));
  return { slots, cols };
}

/** Rows of slots: one per note, one per empty (held) beat. */
export function tabRows(sheet: Sheet, layout: TabLayout = {}): Row[] {
  const rows: Row[] = [];
  if (!sheet.bars) {
    let beat = 0;
    let col = 0;
    const per = layout.notesPerRow && layout.notesPerRow > 0 ? Math.floor(layout.notesPerRow) : Infinity;
    for (const line of sheet.lines ?? []) {
      for (let i = 0; i < line.length; i += Math.min(per, line.length)) {
        const chunk = line.slice(i, i + per);
        col = 0;
        const slots: Slot[] = [];
        for (let j = 0; j < chunk.length; ) {
          let e = j + 1;
          while (e < chunk.length && sheet.notes[chunk[e]].start_ms - sheet.notes[chunk[j]].start_ms <= SIMULTANEOUS_MS) e++;
          const made = noteSlots(chunk.slice(j, e).map((ni) => sheet.notes[ni]), beat++, col);
          slots.push(...made.slots.map((sl) => (sl.kind === "note" ? { ...sl, k: 0, of: 1 } : sl)));
          col += made.cols;
          j = e;
        }
        rows.push({
          slots,
          bars: [],
          firstBar: -1,
          firstNote: chunk[0],
          startMs: sheet.notes[chunk[0]].start_ms,
          endMs: sheet.notes[chunk[chunk.length - 1]].end_ms,
        });
      }
    }
  } else {
    let beat = 0;
    const per = layout.barsPerRow && layout.barsPerRow > 0 ? Math.floor(layout.barsPerRow) : 0;
    const groups = per ? groupBars(sheet, per) : barRows(sheet);
    for (const idx of groups) {
      const row: Row = { slots: [], bars: [], firstBar: idx[0], firstNote: -1, startMs: sheet.bars[idx[0]].startMs, endMs: 0 };
      let col = 0;
      for (const b of idx) {
        row.bars.push({ at: row.slots.length, number: b + 1 });
        for (const cell of sheet.bars[b].cells) {
          if (!cell.notes.length) {
            row.slots.push({ kind: "rest", beat, col });
            col++;
          } else {
            const made = noteSlots(cell.notes.map((i) => sheet.notes[i]), beat, col);
            row.slots.push(...made.slots);
            col += made.cols;
          }
          beat++;
        }
      }
      const first = row.slots.find((s) => s.kind === "note");
      row.firstNote = first && first.kind === "note" ? first.note.index : -1;
      rows.push(row);
    }
  }
  // fill in note-less rows and end times from the following row
  let nextNote = sheet.notes.length;
  for (let r = rows.length - 1; r >= 0; r--) {
    const row = rows[r];
    if (row.firstNote < 0) row.firstNote = nextNote;
    nextNote = row.firstNote;
    if (sheet.bars) {
      const next = rows[r + 1];
      const last = row.slots.reduceRight<number>((m, s) => (m || (s.kind === "note" ? s.note.end_ms : 0)), 0);
      row.endMs = next ? next.startMs : Math.max(last, row.startMs);
    }
  }
  return rows;
}

const TAG_LABEL: Record<string, string> = { h: "H", p: "P", "~": "~", s: "S" };

/** Spoken name of a technique on the destination note ("ตีขึ้นจาก ล"), AI guesses get "AI เดา". */
export function techniqueLabel(tag: string | null, from: string | null, aiGuess: boolean): string {
  const base = tag === "h" ? "ตีขึ้น" : tag === "p" ? "ดึงลง" : tag === "~" ? "สั่นสาย" : tag === "s" ? "สไลด์" : "";
  if (!base) return "";
  return `${base}${from && tag !== "~" ? `จาก ${from}` : ""}${aiGuess ? " AI เดา" : ""}`;
}

/** CSS classes of an H/P arc: solid colour when sure or user-confirmed, dashed amber when the AI guessed unsurely. */
export function arcClass(tag: "h" | "p", unsure: boolean, print = false): string {
  return `arc arc-${tag}${unsure ? " unsure" : ""}${print ? " print" : ""}`;
}

export interface ArcSpan {
  x1: number;
  x2: number;
  half?: "out" | "in"; // cross-row: half arc leaving the old row / entering the new one
}

/** One full arc on the same row, or a half arc out of the old row plus a half arc into the new one. */
export function arcSpans(sameRow: boolean, fromX: number, toX: number, rowLeft: number, prevRowEnd: number): ArcSpan[] {
  if (sameRow) return [{ x1: fromX, x2: toX }];
  return [
    { x1: fromX, x2: prevRowEnd, half: "out" },
    { x1: rowLeft, x2: toX, half: "in" },
  ];
}

const arcLift = (dx: number) => Math.min(18, 7 + Math.abs(dx) * 0.08);

/** SVG path of a quadratic arc above y; apex = middle of the curve. */
export function arcPath(x1: number, x2: number, y: number): { d: string; apexX: number; apexY: number } {
  const lift = arcLift(x2 - x1);
  return { d: `M${x1} ${y} Q${(x1 + x2) / 2} ${y - lift} ${x2} ${y}`, apexX: (x1 + x2) / 2, apexY: y - lift / 2 };
}

/**
 * Slide line between two fret numbers on one string: rising when the pitch goes up, falling when it goes down.
 * When the previous note is on another row (or there is none) a short lead-in line ends at the fret.
 */
export function slidePath(fromX: number | null, toX: number, y: number, up: boolean, fretHalfW = 7): string {
  const x2 = toX - fretHalfW;
  const x1 = fromX !== null && fromX + fretHalfW < x2 - 4 ? fromX + fretHalfW : x2 - 12;
  const dy = up ? 3.5 : -3.5;
  return `M${x1.toFixed(1)} ${(y + dy).toFixed(1)} L${x2.toFixed(1)} ${(y - dy).toFixed(1)}`;
}

/** A beat split into this many notes needs a tuplet number (3, 5, 6, 7...); 2, 4 and 8 are plain beams. */
export function tupletCount(of: number): number | null {
  return of >= 3 && of !== 4 && of !== 8 ? of : null;
}

/** Tuplet bracket under the beams, "└─ 6 ─┘": two hooks and a gap for the number. */
export function tupletBracketPath(x1: number, x2: number, y: number, gapHalf = 6): string {
  const mid = (x1 + x2) / 2;
  const hook = 3;
  if (x2 - x1 < gapHalf * 2 + 4) return "";
  return `M${x1} ${y - hook} L${x1} ${y} L${mid - gapHalf} ${y} M${mid + gapHalf} ${y} L${x2} ${y} L${x2} ${y - hook}`;
}

/** Small wavy line (vibrato) centred on x. */
export function wavePath(x: number, y: number, halfW: number): string {
  const n = 4;
  const w = (halfW * 2) / n;
  let d = `M${x - halfW} ${y}`;
  for (let i = 0; i < n; i++) d += ` q${w / 2} ${i % 2 ? 3 : -3} ${w} 0`;
  return d;
}

const rowAnchors = new WeakMap<object, Anchor[]>();

/**
 * Show the playhead line on the row that holds `ms` (every row hides it when ms is null).
 * Playing: pass the onset of the sounding note so the line jumps; paused: the exact time, interpolated.
 */
export function setScorePlayhead(root: ParentNode, ms: number | null) {
  const rows = [...root.querySelectorAll<SVGSVGElement>("svg.tabrow")];
  let target: SVGSVGElement | null = null;
  if (ms !== null) for (const r of rows) if (Number(r.getAttribute("data-start-ms") ?? 0) <= ms) target = r;
  for (const r of rows) {
    const line = r.querySelector<SVGLineElement>("line.playhead");
    if (!line) continue;
    const x = r === target && ms !== null ? playheadX(rowAnchors.get(r) ?? [], ms) : null;
    if (x === null) line.setAttribute("visibility", "hidden");
    else {
      line.setAttribute("x1", String(x));
      line.setAttribute("x2", String(x));
      line.setAttribute("visibility", "visible");
    }
  }
}

/** Build one SVG per row. */
export function renderTabSheet(sheet: Sheet, o: TabSheetOptions): SVGSVGElement[] {
  const timed = !!sheet.bars;
  const staff = o.staff;
  // vertical layout (viewBox units)
  const yTag = 14;
  const yUp = 26;
  const ySyl = 50;
  const yDown = 60;
  const yStaff = o.tabOnly ? 38 : 90;
  const GAP = o.strings > 4 ? 12 : 13; // between string lines
  const staffH = staff ? (o.strings - 1) * GAP : 0;
  const yStaffEnd = staff ? yStaff + staffH : yDown;
  const yStem0 = yStaffEnd + 7;
  const yStem1 = yStaffEnd + 30;
  const yTuplet = yStem1 + 6; // tuplet bracket line, number centred on it
  const height = (timed ? yTuplet + 6 : yStaffEnd) + 8;

  const vw = o.viewWidth && o.viewWidth > 100 ? o.viewWidth : VIEW_W;
  const X_END = vw - 4;
  const showVib = o.vibrato ?? vibratoEnabled();
  const yArc = yStaff - 3;
  let lastAny: { row: number; x: number; syl: string; midi: number; string: number | null } | null = null;
  const built: { svg: SVGSVGElement; rowEnd: number }[] = [];
  const rows = tabRows(sheet, { barsPerRow: o.barsPerRow, notesPerRow: o.notesPerRow });
  const perRow = o.barsPerRow && o.barsPerRow > 0 ? Math.floor(o.barsPerRow) : 4;
  const minSlots = timed ? perRow * SLOTS_PER_BAR : o.notesPerRow && o.notesPerRow > 0 ? o.notesPerRow : MIN_SLOTS_FREE;
  return rows.map((row, rowNo) => {
    const label = rowNo === 0 && staff ? o.firstRowLabel : undefined;
    const L = label || o.stringNames ? LABEL_W : 4; // left edge of the staff
    const X0 = L + 42; // after the TAB clef
    const last = row.slots[row.slots.length - 1];
    const n = last ? last.col + 1 : 0; // x columns; notes plucked together share one
    const slotW = (X_END - X0) / Math.max(n, minSlots);
    const xOf = (col: number) => X0 + (col + 0.5) * slotW;
    const rowEnd = X0 + n * slotW;
    const svg = el("svg", { viewBox: `0 0 ${vw} ${height}`, class: "tabrow", role: o.print ? "img" : "group" });
    built.push({ svg, rowEnd });
    const anchorPts: Anchor[] = [];
    svg.setAttribute("data-first-bar", String(row.firstBar));
    svg.setAttribute("data-first-note", String(row.firstNote));
    svg.setAttribute("data-start-ms", String(Math.round(row.startMs)));
    svg.setAttribute("data-end-ms", String(Math.round(row.endMs)));
    svg.setAttribute("aria-label", row.slots.map((s) => (s.kind === "note" ? s.note.text : "-")).join(" "));

    // staff lines + clef + left border + 4/4 time signature on first timed row
    if (staff) {
      for (let s = 0; s < o.strings; s++) {
        const y = yStaff + s * GAP;
        svg.appendChild(el("line", { x1: L, x2: rowEnd, y1: y, y2: y, class: "string" }));
        if (o.stringNames?.[s]) svg.appendChild(el("text", { x: L - 6, y: y + 4, class: "rowlabel", "text-anchor": "end" }, o.stringNames[s]));
      }
      // Left closing barline (standard Guitar Pro / international TAB engraving)
      svg.appendChild(el("line", { x1: L, x2: L, y1: yStaff, y2: yStaffEnd, class: "barline" }));
      const mid = yStaff + staffH / 2;
      const step = staffH / 3.2;
      const fs = Math.min(16, Math.max(9, step * 1.15));
      const clefX = rowNo === 0 && timed ? L + 14 : L + 18;
      ["T", "A", "B"].forEach((ch, k) => {
        const t = el("text", { x: clefX, y: mid + (k - 1) * step + fs * 0.35, class: "clef" }, ch);
        t.setAttribute("style", `font-size:${fs.toFixed(1)}px`);
        svg.appendChild(t);
      });
      if (rowNo === 0 && timed) {
        const tsFs = Math.max(10, Math.min(15, staffH * 0.46));
        const tsX = L + 31;
        const top4 = el("text", { x: tsX, y: mid - staffH * 0.08, class: "timesig" }, "4");
        top4.setAttribute("style", `font-size:${tsFs.toFixed(1)}px`);
        const bot4 = el("text", { x: tsX, y: mid + staffH * 0.44, class: "timesig" }, "4");
        bot4.setAttribute("style", `font-size:${tsFs.toFixed(1)}px`);
        svg.appendChild(top4);
        svg.appendChild(bot4);
      }
      if (label) {
        const t = el("text", { x: 1, y: mid + 3.5, class: "rowlabel" }, label);
        t.setAttribute("style", "font-size:9px");
        t.setAttribute("textLength", String(Math.min(LABEL_W - 4, label.length * 6)));
        t.setAttribute("lengthAdjust", "spacingAndGlyphs");
        svg.appendChild(t);
      }
    }

    // bar lines and numbers
    const lineTop = staff ? yStaff : ySyl - 18;
    const lineBot = staff ? yStaffEnd : yDown + 2;
    const barNumY = o.tabOnly && staff ? yStaff - 6 : yTag;
    const barX = (at: number) => X0 + (row.slots[at]?.col ?? n) * slotW;
    if (timed) {
      for (const b of row.bars) {
        const x = barX(b.at);
        svg.appendChild(el("line", { x1: x, x2: x, y1: lineTop, y2: lineBot, class: "barline" }));
        svg.appendChild(el("text", { x: x + 3, y: barNumY, class: "barnum" }, String(b.number)));
      }
      if (rowNo === rows.length - 1) {
        // Final double barline at the end of the piece
        svg.appendChild(el("line", { x1: rowEnd - 4, x2: rowEnd - 4, y1: lineTop, y2: lineBot, class: "barline" }));
        svg.appendChild(el("line", { x1: rowEnd, x2: rowEnd, y1: lineTop, y2: lineBot, class: "barline barline-end" }));
      } else {
        svg.appendChild(el("line", { x1: rowEnd, x2: rowEnd, y1: lineTop, y2: lineBot, class: "barline" }));
      }
    } else if (staff) {
      svg.appendChild(el("line", { x1: rowEnd, x2: rowEnd, y1: lineTop, y2: lineBot, class: "barline" }));
    }

    // notes
    row.slots.forEach((s) => {
      const x = xOf(s.col);
      if (s.kind === "rest") {
        if (!o.tabOnly) svg.appendChild(el("text", { x, y: ySyl, class: "syl rest" }, "-"));
        return;
      }
      const nt = s.note;
      if (s.stack === 0) anchorPts.push({ ms: nt.start_ms, x });
      // the note this H/P starts from: the note played just before it (a hammer-on/pull-off is always
      // from the immediately preceding note, never from an earlier note further back)
      const prev = lastAny;
      const hp = nt.tag === "h" || nt.tag === "p" ? nt.tag : null;
      const legatoUnsure = !o.print && isLegatoUnsure(nt);
      const spoken = techniqueLabel(nt.tag, prev?.syl ?? null, legatoUnsure);
      const g = el("g", { class: "n", "data-i": nt.index });
      if (!o.print) {
        if (isUnsure(nt)) g.classList.add("unsure");
        if (legatoUnsure) g.classList.add("legato-unsure");
        if (!o.tabOnly && !nt.inScale) g.classList.add("offscale");
        if (o.selected === nt.index) g.classList.add("sel");
        g.setAttribute("tabindex", "0");
        g.setAttribute("role", "button");
        g.setAttribute("aria-pressed", o.selected === nt.index ? "true" : "false");
        g.setAttribute(
          "aria-label",
          `${o.tabOnly ? "โน้ต" : `โน้ต ${nt.text}`}${nt.string ? ` สาย ${nt.string} ช่อง ${nt.fret}` : ""} เวลา ${(nt.start_ms / 1000).toFixed(2)} วินาที${nt.tag ? ` เทคนิค ${nt.tag}${spoken ? ` (${spoken})` : ""}` : ""}${nt.accent ? " เน้นเสียง" : ""}${legatoUnsure ? " AI ไม่แน่ใจควรตรวจ" : ""}${isUnsure(nt) ? " ไม่แน่ใจ" : ""}${!o.tabOnly && !nt.inScale ? " นอกบันไดเสียง" : ""}`,
        );
      }
      g.appendChild(el("rect", { x: x - slotW / 2, y: 2, width: slotW, height: height - 4, rx: 4, class: "hl" }));
      const titleText = `${nt.text}${nt.string ? ` · สาย ${nt.string} ช่อง ${nt.fret}` : ""} · ${(nt.start_ms / 1000).toFixed(2)} วิ${legatoUnsure ? " · เทคนิค AI ไม่แน่ใจ (ควรตรวจ)" : ""}`;
      g.appendChild(el("title", {}, titleText));
      // octave dots
      for (let d = 0; !o.tabOnly && d < Math.abs(nt.octave); d++) {
        const y = nt.octave > 0 ? yUp - d * 6 : yDown + d * 6;
        g.appendChild(el("circle", { cx: x, cy: y, r: 2.4, class: "dot" }));
      }
      if (!o.tabOnly) {
        // stacked notes: spread the syllables sideways so they stay readable
        const sx = x + (s.stack - (s.stackOf - 1) / 2) * Math.min(slotW * 0.5, 11);
        g.appendChild(el("text", { x: sx, y: ySyl, class: "syl" }, nt.syllable));
      }
      if (nt.tag === "~") {
        if (showVib) {
          const vib = el("path", { d: wavePath(x, yStaff - 10, Math.min(slotW * 0.4, 12)), class: `vib${legatoUnsure ? " unsure" : ""}` });
          vib.setAttribute("aria-hidden", "true");
          g.appendChild(vib);
        }
      } else if (hp) {
        const baseTag = TAG_LABEL[hp];
        const tagLabel = legatoUnsure ? `${baseTag}?` : baseTag;
        const tagCls = `tag tag-${hp}${legatoUnsure ? " legato-unsure" : ""}`;
        let lx = x;
        let ly = yTag;
        if (staff && prev) {
          const spans = arcSpans(prev.row === rowNo, prev.x, x, L, built[prev.row]?.rowEnd ?? prev.x);
          for (const sp of spans) {
            const { d, apexX, apexY } = arcPath(sp.x1, sp.x2, yArc);
            const arc = el("path", { d, class: arcClass(hp, legatoUnsure, !!o.print) });
            arc.setAttribute("aria-hidden", "true");
            if (sp.half === "out") built[prev.row].svg.appendChild(arc);
            else {
              g.appendChild(arc);
              lx = apexX;
              ly = apexY - 2;
            }
          }
        }
        g.appendChild(el("text", { x: lx, y: ly, class: tagCls }, tagLabel));
      } else if (nt.tag === "s") {
        g.appendChild(el("text", { x: x - Math.min(slotW * 0.35, 10), y: staff ? yArc - 4 : yTag, class: "tag tag-s" }, TAG_LABEL.s));
      }
      if (nt.accent) {
        // accent ">" above the staff (or above the syllable row when there is no staff)
        const ay = staff ? yStaff - 10 : yTag;
        const ax = nt.tag === "s" || hp ? x + 7 : x;
        const acc = el("path", { d: `M${ax - 4} ${ay - 3} L${ax + 4} ${ay} L${ax - 4} ${ay + 3}`, class: "accent" });
        acc.setAttribute("aria-hidden", "true");
        g.appendChild(acc);
      }
      if (staff) {
        if (nt.string) {
          const y = yStaff + (nt.string - 1) * GAP;
          const label = String(nt.fret);
          const w = 7 * label.length + 4;
          if (nt.tag === "s") {
            const sameString = prev && prev.row === rowNo && prev.string === nt.string;
            const up = prev ? nt.midi >= prev.midi : true;
            const sl = el("path", { d: slidePath(sameString ? prev!.x : null, x, y, up, w / 2), class: "slide" });
            sl.setAttribute("aria-hidden", "true");
            g.appendChild(sl);
          }
          g.appendChild(el("rect", { x: x - w / 2, y: y - GAP / 2, width: w, height: GAP, class: "fretbg" }));
          g.appendChild(el("text", { x, y: y + 4.5, class: "fret" }, label));
        } else {
          g.appendChild(el("text", { x, y: yStaff + staffH / 2 + 4.5, class: "fret nopos" }, "×"));
        }
      }
      if (timed && s.stack === 0) g.appendChild(el("line", { x1: x, x2: x, y1: yStem0, y2: yStem1, class: "stem" }));
      svg.appendChild(g);
      const here = { row: rowNo, x, syl: nt.syllable, midi: nt.midi, string: nt.string };
      lastAny = here;
    });

    // beams: notes sharing a beat are beamed (2-3 = eighths, 4-7 = sixteenths, 8+ = thirty-seconds);
    // odd groups (3, 5, 6, 7...) get a tuplet bracket "└─ 6 ─┘" under the beams
    if (timed) {
      for (const s of row.slots) {
        if (s.kind !== "note" || s.stack !== 0 || s.k !== 0 || s.of < 2) continue;
        const x1 = xOf(s.col);
        const x2 = xOf(s.col + s.of - 1);
        const beams = s.of >= 8 ? 3 : s.of >= 4 ? 2 : 1;
        for (let b = 0; b < beams; b++) {
          svg.appendChild(el("rect", { x: x1 - 0.7, y: yStem1 - 3 - b * 6, width: x2 - x1 + 1.4, height: 3, class: "beam" }));
        }
        const tup = tupletCount(s.of);
        if (tup) {
          const d = tupletBracketPath(x1, x2, yTuplet);
          if (d) svg.appendChild(el("path", { d, class: "tuplet-bracket" }));
          svg.appendChild(el("text", { x: (x1 + x2) / 2, y: yTuplet + 3.5, class: "tuplet" }, String(tup)));
        }
      }
    }
    // playhead line (screen only): hidden until setScorePlayhead moves it
    if (!o.print) {
      const first = anchorPts[0];
      const last = anchorPts[anchorPts.length - 1];
      const pts = [...anchorPts];
      if (!first || row.startMs < first.ms) pts.unshift({ ms: row.startMs, x: X0 });
      if (!last || row.endMs > last.ms) pts.push({ ms: row.endMs, x: rowEnd });
      rowAnchors.set(svg, monotoneAnchors(pts));
      const ph = el("line", { x1: X0, x2: X0, y1: 2, y2: height - 2, class: "playhead", visibility: "hidden" });
      ph.setAttribute("aria-hidden", "true");
      svg.appendChild(ph);
    }
    return svg;
  });
}

/** Title block like a printed tab page: centred title, then tempo and tuning on the left. */
export function renderTabHeader(title: string, lines: string[]): HTMLElement {
  const head = document.createElement("div");
  head.className = "tabhead";
  const h = document.createElement("h1");
  h.textContent = title;
  head.appendChild(h);
  for (const l of lines) {
    const p = document.createElement("p");
    p.textContent = l;
    head.appendChild(p);
  }
  return head;
}
