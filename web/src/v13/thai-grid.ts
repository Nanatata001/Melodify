/**
 * Thai 8-room notation table (โน้ตเพลงไทย/ลายพิณ 8 ห้องต่อแถว): one room per beat, 4 sub-beats per room,
 * "." for a silent or held sub-beat ("...ม", ".ซ.ล", "ซลทม"). A beat holding more than 4 notes (a fast
 * sextuplet run) keeps every note in its room instead of cutting it to 4.
 *
 * Pure: builds rooms and an HTML string, so the score view and the A4 print share one renderer.
 */
import type { Sheet } from "../notemapper/mapper";
import type { CompositionItem } from "./types";

export const ROOMS_PER_ROW = 8;
export const SUBBEATS = 4;

export interface ThaiToken {
  text: string;
  /** compositionItems index (drives the playback highlight), null for "." */
  idx: number | null;
  /** sheet note index (drives selection in the TAB / inspector), null when there is no sheet */
  note: number | null;
}

export interface ThaiRoom {
  tokens: ThaiToken[];
}

const dot = (): ThaiToken => ({ text: ".", idx: null, note: null });
const emptyRoom = (): ThaiRoom => ({ tokens: Array.from({ length: SUBBEATS }, dot) });

/**
 * Syllable with its octave mark: high = นิคหิต (ํ), low = พินทุ (ฺ). The mark sits on the base
 * consonant, before a sharp sign: "ฟ#" one octave up is "ฟํ#", not "ฟ#ํ".
 */
export function thaiOctaveText(syl: string, octave: number): string {
  if (!octave || !syl) return syl;
  const mark = octave > 0 ? "ํ" : "ฺ";
  return syl.slice(0, 1) + mark + syl.slice(1);
}

function isNoteOrRest(item: CompositionItem): item is Extract<CompositionItem, { type: "note" | "rest" }> {
  return item.type === "note" || item.type === "rest";
}

/** Rooms for the whole song, padded to full rows of 8. `thaiOf` names a MIDI note for unbarred items. */
export function buildThaiRooms(
  items: readonly CompositionItem[],
  sheet: Sheet | null | undefined,
  thaiOf: (midi: number) => string,
): ThaiRoom[] {
  const rooms: ThaiRoom[] = [];

  if (sheet?.bars?.length) {
    // sheet note index -> compositionItems index (chords are not notes)
    const itemIdxByNoteIdx: number[] = [];
    items.forEach((it, idx) => {
      if (isNoteOrRest(it)) itemIdxByNoteIdx.push(idx);
    });
    const tok = (n: Sheet["notes"][number]): ThaiToken => ({
      text: thaiOctaveText(n.syllable, n.octave),
      idx: itemIdxByNoteIdx[n.index] ?? null,
      note: n.index,
    });
    const defaultBeatMs = 60000 / (sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 108);

    sheet.bars.forEach((bar, bIdx) => {
      const nextBar = sheet.bars![bIdx + 1];
      const barDur = nextBar
        ? Math.max(200, nextBar.startMs - bar.startMs)
        : Math.max(200, defaultBeatMs * Math.max(1, bar.cells.length));
      const beatDur = barDur / Math.max(1, bar.cells.length);
      bar.cells.forEach((cell, beatIdx) => {
        const notes = cell.notes.map((ni) => sheet.notes[ni]).filter(Boolean);
        if (notes.length > SUBBEATS) {
          // dense run (5, 6, 7... notes in one beat): every note gets its own sub-beat
          rooms.push({ tokens: notes.map(tok) });
          return;
        }
        const slots = Array.from({ length: SUBBEATS }, dot);
        if (notes.length === 1) {
          // Thai convention: a lone note on the beat is written at the end of its room ("...ม")
          const beatStart = bar.startMs + beatIdx * beatDur;
          const frac = Math.max(0, Math.min(0.99, (notes[0].start_ms - beatStart) / beatDur));
          const pos = frac < 0.25 ? 3 : Math.min(3, Math.floor(frac * 4));
          slots[pos] = tok(notes[0]);
        } else if (notes.length === 2) {
          slots[1] = tok(notes[0]);
          slots[3] = tok(notes[1]);
        } else if (notes.length === 3) {
          for (let k = 0; k < 3; k++) slots[k + 1] = tok(notes[k]);
        } else if (notes.length === 4) {
          for (let k = 0; k < 4; k++) slots[k] = tok(notes[k]);
        }
        rooms.push({ tokens: slots });
      });
    });
  } else {
    // Manual / unbarred items: pack into 4-sub-beat rooms using each item's beat duration
    const subbeats: ThaiToken[] = [];
    items.forEach((item, idx) => {
      if (!isNoteOrRest(item)) return;
      const steps = Math.max(1, Math.round((Number(item.dur) || 1) * 2));
      for (let k = 0; k < steps - 1; k++) subbeats.push(dot());
      subbeats.push(item.type === "rest" ? dot() : { text: thaiOf(item.midi), idx, note: null });
    });
    if (!subbeats.length && sheet?.notes.length) {
      // Free-Time sheet without items (e.g. print): no rhythm to place, one note per sub-beat in order
      for (const n of sheet.notes) subbeats.push({ text: thaiOctaveText(n.syllable, n.octave), idx: null, note: n.index });
    }
    const total = Math.max(ROOMS_PER_ROW, Math.ceil(subbeats.length / SUBBEATS));
    for (let r = 0; r < total; r++) {
      rooms.push({ tokens: Array.from({ length: SUBBEATS }, (_, s) => subbeats[r * SUBBEATS + s] ?? dot()) });
    }
  }

  const padded = Math.max(ROOMS_PER_ROW, Math.ceil(rooms.length / ROOMS_PER_ROW) * ROOMS_PER_ROW);
  while (rooms.length < padded) rooms.push(emptyRoom());
  return rooms;
}

const rowKey = (row: readonly ThaiRoom[]) => row.map((r) => r.tokens.map((t) => t.text).join("")).join("|");
const rowIsEmpty = (row: readonly ThaiRoom[]) => row.every((r) => r.tokens.every((t) => t.text === "."));

/**
 * Repeated passages (ท่อนซ้ำ): for each row, whether it repeats the row right before it note for note.
 * An empty row never counts as a repeat.
 */
export function repeatedRows(rooms: readonly ThaiRoom[]): boolean[] {
  const rows: ThaiRoom[][] = [];
  for (let i = 0; i < rooms.length; i += ROOMS_PER_ROW) rows.push(rooms.slice(i, i + ROOMS_PER_ROW));
  return rows.map((row, r) => r > 0 && !rowIsEmpty(row) && rowKey(row) === rowKey(rows[r - 1]));
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface ThaiGridHtmlOptions {
  /** Clickable notes (score view); off for print. */
  interactive?: boolean;
  /** Mark rows that repeat the previous row with ( ... ) and a "ซ้ำ" badge (default on). */
  markRepeats?: boolean;
}

export function thaiGridHtml(rooms: readonly ThaiRoom[], opts: ThaiGridHtmlOptions = {}): string {
  const interactive = opts.interactive ?? true;
  const repeats = opts.markRepeats === false ? [] : repeatedRows(rooms);
  let html = `<div class="thai-std-table" role="grid" aria-label="Thai 8-room notation table">`;
  for (let i = 0, r = 0; i < rooms.length; i += ROOMS_PER_ROW, r++) {
    const rep = repeats[r];
    html += `<div class="thai-std-row${rep ? " is-repeat" : ""}" role="row"${rep ? ` title="ท่อนซ้ำ (เหมือนแถวก่อนหน้า)"` : ""}>`;
    for (let c = 0; c < ROOMS_PER_ROW; c++) {
      const room = rooms[i + c];
      const n = room.tokens.length;
      const firstIdx = room.tokens.find((tk) => tk.idx !== null)?.idx ?? null;
      let inner = room.tokens
        .map((tk) => {
          if (tk.idx === null && tk.note === null) return `<span class="thai-sub is-dot">${esc(tk.text)}</span>`;
          const attrs =
            (tk.idx !== null ? ` data-idx="${tk.idx}"` : "") +
            (tk.note !== null ? ` data-note="${tk.note}"` : "") +
            (interactive ? ` role="button" tabindex="0" aria-label="โน้ต ${esc(tk.text)}"` : "");
          return `<span class="thai-sub thai-cell"${attrs}>${esc(tk.text)}</span>`;
        })
        .join("");
      if (rep && c === 0) inner = `<span class="thai-rep thai-rep-open" aria-hidden="true">(</span>${inner}`;
      if (rep && c === ROOMS_PER_ROW - 1) inner += `<span class="thai-rep thai-rep-close" aria-hidden="true">)</span><span class="thai-rep-badge">ซ้ำ</span>`;
      const cls = `thai-std-cell${n > SUBBEATS ? " is-dense" : ""}`;
      html += `<div class="${cls}" role="gridcell"${firstIdx !== null ? ` data-room-idx="${firstIdx}"` : ""}${n > SUBBEATS ? ` data-tuplet="${n}"` : ""}>${inner}</div>`;
    }
    html += `</div>`;
  }
  return html + `</div>`;
}
