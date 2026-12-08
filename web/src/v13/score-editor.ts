/**
 * Unified Score Editor & A4 Sheet Engine.
 *
 * Ported from `melody page v.1.3/js/score-editor.js` into a strict ES module.
 * Everything that used to hang off `window.MelodyScore` is a named export, and
 * translations are injected through an optional {@link Translator} instead of
 * a `window.MelodyI18N` / `window.t` global. All DOM access is limited to the
 * score-sheet ids rendered by {@link renderUnifiedScore}, so the module stays
 * safe to import from the Vite app entry.
 *
 * - Single source of truth: `compositionItems` unifies notes, rests and chords.
 * - One SVG rendering set, toggled cleanly between Edit and A4 Paper mode.
 * - Full-octave Thai solfège, 3-string Phin fretboard and scale lock.
 */

import type {
  CompositionItem,
  MusicalKeyId,
  PhinTuningId,
  ScaleLockId,
  StudioProject,
  UiState,
} from "./types";

/** Optional i18n hook: `key` lookup with an English/Thai `fallback`. */
export type Translator = (key: string, fallback?: string) => string;

/** A position on the three-string Phin fretboard. */
export interface PhinFretPosition {
  stringIdx: number;
  fret: number;
  /** Resolved pitch, present when the position comes from a fretboard click. */
  midi?: number;
}

/** Musical key metadata; ids never collide across major/minor/pentatonic. */
export interface MusicalKeyInfo {
  readonly id: MusicalKeyId;
  readonly semitones: number;
  readonly mode: "major" | "minor" | "minor_pent";
  readonly labelKey: string;
}

export const MUSICAL_KEYS: Record<MusicalKeyId, MusicalKeyInfo> = {
  phin_pentatonic: {
    id: "phin_pentatonic",
    semitones: 9,
    mode: "minor_pent",
    labelKey: "keyPhinOpt",
  },
  C_major: { id: "C_major", semitones: 0, mode: "major", labelKey: "keyCmaj" },
  D_major: { id: "D_major", semitones: 2, mode: "major", labelKey: "keyDmaj" },
  E_major: { id: "E_major", semitones: 4, mode: "major", labelKey: "keyEmaj" },
  F_major: { id: "F_major", semitones: 5, mode: "major", labelKey: "keyFmaj" },
  G_major: { id: "G_major", semitones: 7, mode: "major", labelKey: "keyGmaj" },
  A_major: { id: "A_major", semitones: 9, mode: "major", labelKey: "keyAmaj" },
  A_minor: { id: "A_minor", semitones: 9, mode: "minor", labelKey: "keyAmin" },
  D_minor: { id: "D_minor", semitones: 2, mode: "minor", labelKey: "keyDmin" },
};

/** Open-string MIDI notes for each supported Phin tuning (high → low). */
export interface PhinTuning {
  readonly name: string;
  readonly strings: readonly [number, number, number];
}

export const PHIN_TUNINGS: Record<PhinTuningId, PhinTuning> = {
  Am: { name: "Am (E4 - A3 - E3)", strings: [64, 57, 52] },
  Gm: { name: "Gm (D4 - G3 - D3)", strings: [62, 55, 50] },
  Em: { name: "Em (E4 - B3 - E3)", strings: [64, 59, 52] },
};

/** Pitch-class restriction for the fretboard. `null` means free play. */
export interface ScaleLock {
  readonly root: number;
  readonly pcs: readonly number[];
}

export const SCALE_LOCKS: Record<ScaleLockId, ScaleLock | null> = {
  free: null,
  am_phin: { root: 9, pcs: [9, 0, 2, 4, 7] }, // A C D E G
  gm_phin: { root: 7, pcs: [7, 10, 0, 2, 5] }, // G Bb C D F
  c_major: { root: 0, pcs: [0, 2, 4, 5, 7, 9, 11] },
};

const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

const THAI_BASE = [
  "ด",
  "ด",
  "ร",
  "ร",
  "ม",
  "ฟ",
  "ฟ",
  "ซ",
  "ซ",
  "ล",
  "ล",
  "ท",
] as const;

const IS_SHARP = [
  false,
  true,
  false,
  true,
  false,
  false,
  true,
  false,
  true,
  false,
  true,
  false,
] as const;

/** Diatonic steps from C4 (MIDI 60) for standard treble-clef placement. */
const PC_TO_DIATONIC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;
const DIATONIC_TO_PC = [0, 2, 4, 5, 7, 9, 11] as const;

/** On-screen piano mapped to the computer keyboard (C4 → E5). */
export interface PianoKey {
  midi: number;
  key: string;
  sharp: boolean;
}

export const PIANO_LAYOUT: readonly PianoKey[] = [
  { midi: 60, key: "A", sharp: false },
  { midi: 61, key: "W", sharp: true },
  { midi: 62, key: "S", sharp: false },
  { midi: 63, key: "E", sharp: true },
  { midi: 64, key: "D", sharp: false },
  { midi: 65, key: "F", sharp: false },
  { midi: 66, key: "T", sharp: true },
  { midi: 67, key: "G", sharp: false },
  { midi: 68, key: "Y", sharp: true },
  { midi: 69, key: "H", sharp: false },
  { midi: 70, key: "U", sharp: true },
  { midi: 71, key: "J", sharp: false },
  { midi: 72, key: "K", sharp: false },
  { midi: 73, key: "O", sharp: true },
  { midi: 74, key: "L", sharp: false },
  { midi: 76, key: ";", sharp: false },
];

export interface PadNote {
  midi: number;
  key: string;
}

export const PAD_NOTES: readonly PadNote[] = [
  { midi: 57, key: "1" },
  { midi: 60, key: "2" },
  { midi: 62, key: "3" },
  { midi: 64, key: "4" },
  { midi: 65, key: "5" },
  { midi: 67, key: "6" },
  { midi: 69, key: "7" },
  { midi: 71, key: "8" },
  { midi: 72, key: "9" },
  { midi: 74, key: "0" },
];

export interface PadChord {
  chord: string;
  key: string;
}

export const PAD_CHORDS: readonly PadChord[] = [
  { chord: "Am", key: "Q" },
  { chord: "C", key: "W" },
  { chord: "Dm", key: "E" },
  { chord: "Em", key: "R" },
  { chord: "G", key: "T" },
  { chord: "F", key: "Y" },
];

/** Note or rest entry, i.e. an item that carries a MIDI pitch or silence. */
type NoteOrRest = Extract<
  CompositionItem,
  { type: "note" } | { type: "rest" }
>;

function isNoteOrRest(item: CompositionItem): item is NoteOrRest {
  return item.type === "note" || item.type === "rest";
}

function resolveTuning(tuningId: string): PhinTuning {
  return PHIN_TUNINGS[tuningId as PhinTuningId] ?? PHIN_TUNINGS.Am;
}

function byId<T extends Element = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

/** Short, collision-resistant id for a composition entry. */
export function uid(): string {
  return "it_" + Math.random().toString(36).slice(2, 9);
}

export function midiToName(midi: number): string {
  const m = Math.max(24, Math.min(108, Math.round(midi)));
  const oct = Math.floor(m / 12) - 1;
  return NOTE_NAMES[m % 12] + oct;
}

/**
 * Full-octave accurate Thai solfège. The octave combining mark always sits on
 * the base consonant, before the `#` accidental.
 */
export function midiToThaiNote(midi: number): string {
  const m = Math.max(24, Math.min(108, Math.round(midi)));
  const pc = ((m % 12) + 12) % 12;
  const oct = Math.floor(m / 12) - 1; // MIDI 60 = C4
  let mark = "";
  if (oct < 4) mark = "\u0E3A"; // low dot
  else if (oct > 4) mark = "\u0E4D"; // high ring
  return THAI_BASE[pc] + mark + (IS_SHARP[pc] ? "#" : "");
}

/**
 * Treble staff placement. E4=64 → y=124, G4=67 → 110, B4=71 → 96,
 * D5=74 → 82, F5=77 → 68. C4 (step 0) sits on a ledger line at y=138 and
 * each diatonic step moves 7px upward.
 */
export function midiToStaffY(midi: number): number {
  const oct = Math.floor(midi / 12) - 5; // C4 (60) → 0
  const pc = ((midi % 12) + 12) % 12;
  const stepFromC4 = oct * 7 + PC_TO_DIATONIC[pc];
  return 138 - stepFromC4 * 7;
}

export function staffYToMidi(y: number): number {
  const stepFromC4 = Math.round((138 - y) / 7);
  const clamped = Math.max(-4, Math.min(14, stepFromC4));
  const oct = Math.floor(clamped / 7);
  const idx = ((clamped % 7) + 7) % 7;
  return 60 + oct * 12 + DIATONIC_TO_PC[idx];
}

/** Lowest playable fret within 0–12, wrapping octaves into Phin range. */
export function findBestPhinFret(
  midi: number,
  tuningId: PhinTuningId | string,
): PhinFretPosition {
  const tuning = resolveTuning(tuningId);
  let best: PhinFretPosition | null = null;

  tuning.strings.forEach((openMidi, sIdx) => {
    const fret = midi - openMidi;
    if (fret >= 0 && fret <= 12 && (!best || fret < best.fret)) {
      best = { stringIdx: sIdx, fret };
    }
  });
  if (best) return best;

  // Wrap octave into the playable Phin range.
  let adj = midi;
  while (adj < tuning.strings[2]) adj += 12;
  while (adj > tuning.strings[0] + 12) adj -= 12;
  for (let s = 0; s < 3; s++) {
    const fret = adj - tuning.strings[s];
    if (fret >= 0 && fret <= 12) return { stringIdx: s, fret };
  }
  return { stringIdx: 0, fret: 0 };
}

/** Authentic Isan Lam Plearn Am-pentatonic phrase with unified chords. */
export function createPhinDemoItems(): CompositionItem[] {
  return [
    { id: uid(), type: "chord", chord: "Am", dur: 1 },
    { id: uid(), type: "note", midi: 69, dur: 1 }, // ล
    { id: uid(), type: "note", midi: 72, dur: 0.5 }, // ดํ
    { id: uid(), type: "note", midi: 74, dur: 0.5 }, // รํ
    { id: uid(), type: "note", midi: 76, dur: 1 }, // มํ
    { id: uid(), type: "note", midi: 74, dur: 1 }, // รํ
    { id: uid(), type: "chord", chord: "G", dur: 1 },
    { id: uid(), type: "note", midi: 72, dur: 1 }, // ดํ
    { id: uid(), type: "note", midi: 69, dur: 0.5 }, // ล
    { id: uid(), type: "note", midi: 67, dur: 0.5 }, // ซ
    { id: uid(), type: "note", midi: 64, dur: 1 }, // ม
    { id: uid(), type: "chord", chord: "Em", dur: 1 },
    { id: uid(), type: "note", midi: 67, dur: 1 }, // ซ
    { id: uid(), type: "note", midi: 69, dur: 2 }, // ล
  ];
}

/** Deterministic demo transcription seeded by the project label. */
export function createTranscribedItems(seedLabel?: string): CompositionItem[] {
  const base =
    seedLabel && seedLabel.toLowerCase().includes("g") ? 67 : 69;
  const offsets = [0, 3, 5, 7, 5, 3, 0, -2, 0, 3, 5, 0];
  const items: CompositionItem[] = [
    { id: uid(), type: "chord", chord: base === 67 ? "Gm" : "Am", dur: 1 },
  ];

  offsets.forEach((off, idx) => {
    if (idx === 4) {
      items.push({
        id: uid(),
        type: "chord",
        chord: base === 67 ? "F" : "G",
        dur: 1,
      });
    }
    if (idx === 8) {
      items.push({
        id: uid(),
        type: "chord",
        chord: base === 67 ? "Dm" : "Em",
        dur: 1,
      });
    }
    items.push({
      id: uid(),
      type: "note",
      midi: base + off,
      dur: idx % 3 === 1 ? 0.5 : 1,
    });
  });

  return items;
}

/** Callbacks + data required to paint the unified score surface. */
export interface ScoreRenderContext {
  project: StudioProject;
  ui: UiState;
  /** Optional i18n hook; falls back to the supplied label otherwise. */
  t?: Translator;
  onDeleteItem?: (id: string) => void;
  onAuditionItem?: (item: CompositionItem) => void;
  onFretClick?: (position: PhinFretPosition) => void;
}

// =========================================================================
// RENDER UNIFIED SCORE (single SVG set — toggles cleanly to A4 paper mode)
// =========================================================================

export function renderUnifiedScore(ctx: ScoreRenderContext): void {
  const { project, ui } = ctx;
  const t: Translator = ctx.t ?? ((key, fallback) => fallback ?? key);
  const items = project.compositionItems ?? [];
  const paperMode = ui.scoreMode === "paper";
  const tuningId = ui.phinTuning || "Am";
  const viewFilter = ui.scoreViewFilter || "all";

  // Unified shell mode & visibility.
  const shell = byId("scoreSheetShell");
  if (shell) shell.classList.toggle("paper-mode", paperMode);

  const modeEditBtn = byId("btnScoreModeEdit");
  const modePaperBtn = byId("btnScoreModePaper");
  if (modeEditBtn) {
    modeEditBtn.classList.toggle("active", !paperMode);
    modeEditBtn.setAttribute("aria-pressed", String(!paperMode));
  }
  if (modePaperBtn) {
    modePaperBtn.classList.toggle("active", paperMode);
    modePaperBtn.setAttribute("aria-pressed", String(paperMode));
  }

  // Section visibility filter (AlphaTab-style).
  const secStaff = byId("scoreSectionStaff");
  const secThai = byId("scoreSectionThai");
  const secStamps = byId("scoreSectionStamps");
  const secTab = byId("scoreSectionTab");
  if (secStaff) {
    secStaff.classList.toggle(
      "hidden",
      viewFilter === "tab" || viewFilter === "thai",
    );
  }
  if (secThai) secThai.classList.toggle("hidden", false);
  if (secStamps) secStamps.classList.toggle("hidden", viewFilter === "thai");
  if (secTab) {
    secTab.classList.toggle(
      "hidden",
      viewFilter === "staff" || viewFilter === "thai",
    );
  }

  // Sync title / composer / lyrics without clobbering the focused field.
  const titleInput = byId<HTMLInputElement>("scoreTitleInput");
  if (titleInput && document.activeElement !== titleInput) {
    titleInput.value = project.title || "";
  }
  const compInput = byId<HTMLInputElement>("scoreComposerInput");
  if (compInput && document.activeElement !== compInput) {
    compInput.value = project.composer || "";
  }
  const lyricsArea = byId<HTMLTextAreaElement>("scoreLyricsInput");
  if (lyricsArea && document.activeElement !== lyricsArea) {
    lyricsArea.value = project.lyrics || "";
  }

  const a4Meta = byId("paperA4KeyMeta");
  if (a4Meta) {
    const kObj = MUSICAL_KEYS[project.musicalKey] ?? MUSICAL_KEYS.phin_pentatonic;
    a4Meta.textContent = `${t(kObj.labelKey)} · ${project.bpm || 105} BPM · Phin ${tuningId}`;
  }

  renderStaffSvg(items, paperMode, ui.scoreZoom || 100);
  renderThaiGrid(items, project.sheet);
  renderUnifiedStamps(items, ctx.onDeleteItem, ctx.onAuditionItem, t);
  renderPhinTab(items, tuningId);
  renderFretboard(tuningId, ui.scaleLock || "free", ctx.onFretClick, t);
}

function renderStaffSvg(
  items: readonly CompositionItem[],
  paperMode: boolean,
  zoomPct: number,
): void {
  const svg = byId<SVGSVGElement>("unifiedStaffSvg");
  if (!svg) return;

  const lineColor = paperMode ? "#4a5160" : "#3a4254";
  const noteColor = paperMode ? "#14171e" : "#eceff4";
  const accentColor = paperMode ? "#8a621c" : "#cfa355";
  const subColor = paperMode ? "#5b6374" : "#9ba4b5";

  const scale = Math.max(80, Math.min(140, Number(zoomPct) || 100)) / 100;
  svg.style.width = `${Math.round(1100 * scale)}px`;
  svg.style.height = `${Math.round(185 * scale)}px`;

  let html = "";
  // Five staff lines: y = 68, 82, 96, 110, 124.
  [68, 82, 96, 110, 124].forEach((y) => {
    html += `<line x1="20" y1="${y}" x2="1080" y2="${y}" stroke="${lineColor}" stroke-width="1.2"/>`;
  });

  // Treble clef symbol & 4/4 signature.
  html += `<text x="30" y="116" font-size="56" fill="${accentColor}" font-family="serif" pointer-events="none">𝄞</text>`;
  html += `<text x="72" y="92" font-size="18" font-weight="700" fill="${subColor}" pointer-events="none">4</text>`;
  html += `<text x="72" y="116" font-size="18" font-weight="700" fill="${subColor}" pointer-events="none">4</text>`;

  // Bar lines.
  [325, 575, 825, 1075].forEach((bx) => {
    html += `<line x1="${bx}" y1="68" x2="${bx}" y2="124" stroke="${lineColor}" stroke-width="1.2"/>`;
  });

  // Chords float above the next note slot, so they are never lost.
  let x = 112;
  const stepX = 56;

  items.forEach((item, idx) => {
    if (x > 1045) return;

    if (item.type === "chord") {
      html += `<g class="svg-item" data-idx="${idx}"><title>${escapeXml(item.chord)} · chord</title>
          <rect x="${x - 16}" y="14" width="38" height="22" rx="6" fill="${paperMode ? "#ece3cf" : "rgba(207,163,85,0.16)"}" stroke="${accentColor}" stroke-width="1"/>
          <text x="${x + 3}" y="29" text-anchor="middle" font-size="12" font-weight="700" fill="${accentColor}">${escapeXml(item.chord)}</text>
        </g>`;
      return;
    }

    if (item.type === "rest") {
      html += `<g class="svg-item" data-idx="${idx}" data-x="${x}">
          <text x="${x}" y="102" text-anchor="middle" font-size="22" font-weight="700" fill="${subColor}">𝄽</text>
          <text x="${x}" y="166" text-anchor="middle" font-size="12" fill="${subColor}">-</text>
        </g>`;
      x += stepX;
      return;
    }

    const y = midiToStaffY(item.midi);
    const thai = midiToThaiNote(item.midi);
    const sharp = IS_SHARP[((item.midi % 12) + 12) % 12];
    const dur = Number(item.dur) || 1;
    const isHollow = dur >= 2;

    html += `<g class="svg-item" data-idx="${idx}" data-x="${x}"><title>${escapeXml(
      thai,
    )} · MIDI ${item.midi} · ${dur} beat</title>`;
    // Ledger lines (C4=138, A3=152, A5=54).
    if (y >= 138) {
      for (let ly = 138; ly <= y; ly += 14) {
        html += `<line x1="${x - 13}" y1="${ly}" x2="${x + 13}" y2="${ly}" stroke="${lineColor}" stroke-width="1.2"/>`;
      }
    }
    if (y <= 54) {
      for (let ly = 54; ly >= y; ly -= 14) {
        html += `<line x1="${x - 13}" y1="${ly}" x2="${x + 13}" y2="${ly}" stroke="${lineColor}" stroke-width="1.2"/>`;
      }
    }
    if (sharp) {
      html += `<text x="${x - 18}" y="${y + 5}" font-size="14" font-weight="700" fill="${accentColor}">♯</text>`;
    }
    // Notehead.
    html += `<ellipse cx="${x}" cy="${y}" rx="7.8" ry="5.6" transform="rotate(-18 ${x} ${y})" fill="${isHollow ? "none" : noteColor}" stroke="${noteColor}" stroke-width="2"/>`;
    // Stem (unless whole note).
    if (dur < 4) {
      const stemUp = y >= 96;
      const sx = stemUp ? x + 6.8 : x - 6.8;
      const sy2 = stemUp ? y - 34 : y + 34;
      html += `<line x1="${sx}" y1="${y}" x2="${sx}" y2="${sy2}" stroke="${noteColor}" stroke-width="1.8"/>`;
      if (dur <= 0.5) {
        const fy = stemUp ? sy2 + 12 : sy2 - 12;
        html += `<path d="M${sx} ${sy2} Q${sx + 10} ${(sy2 + fy) / 2} ${sx + 7} ${fy}" stroke="${noteColor}" stroke-width="2" fill="none"/>`;
      }
    }
    // Thai solfège label directly under the note.
    html += `<text x="${x}" y="168" text-anchor="middle" font-size="13" font-weight="600" fill="${accentColor}">${escapeXml(thai)}</text>`;
    html += `</g>`;

    x += stepX;
  });

  // Coupled playback cursor line.
  html += `<line id="scorePlayheadLine" x1="112" y1="40" x2="112" y2="176" stroke="${accentColor}" stroke-width="2" stroke-dasharray="4 3" style="display:none"/>`;

  svg.innerHTML = html;
}

function formatThaiCellOctave(syl: string, octave: number): string {
  if (octave > 0) return `${syl}\u0E4D`; // high dot (นิคหิต ํ)
  if (octave < 0) return `${syl}\u0E3A`; // low dot (พินทุ ฺ)
  return syl;
}

/**
 * Render standard Thai 8-room × 4-subbeat grid table (โน้ตเพลงไทย/ลายพิณ 8 ห้องต่อแถว),
 * using "." for silent/held subbeats (e.g. "...ม", ".ซ.ล", "ซลทม") across the full song.
 */
function renderThaiGrid(items: readonly CompositionItem[], sheet?: StudioProject["sheet"]): void {
  const grid = byId("thaiBarsGrid");
  if (!grid) return;

  interface RoomCell {
    tokens: { text: string; idx: number | null }[];
  }
  const rooms: RoomCell[] = [];

  if (sheet?.bars?.length) {
    // Build a lookup from note.index -> compositionItems index (skipping chord items)
    const itemIdxByNoteIdx: number[] = [];
    items.forEach((it, idx) => {
      if (isNoteOrRest(it)) itemIdxByNoteIdx.push(idx);
    });

    for (let bIdx = 0; bIdx < sheet.bars.length; bIdx++) {
      const bar = sheet.bars[bIdx];
      const nextBar = sheet.bars[bIdx + 1];
      const defaultBeatMs = 60000 / (sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 108);
      const barDur = nextBar
        ? Math.max(200, nextBar.startMs - bar.startMs)
        : Math.max(200, defaultBeatMs * Math.max(1, bar.cells.length));
      const beatDur = barDur / Math.max(1, bar.cells.length);
      bar.cells.forEach((cell, beatIdx) => {
        const slots: { text: string; idx: number | null }[] = [
          { text: ".", idx: null },
          { text: ".", idx: null },
          { text: ".", idx: null },
          { text: ".", idx: null },
        ];
        const beatStart = bar.startMs + beatIdx * beatDur;
        const notes = cell.notes.map((ni) => sheet.notes[ni]).filter(Boolean);
        if (notes.length === 1) {
          const n = notes[0];
          const frac = Math.max(0, Math.min(0.99, (n.start_ms - beatStart) / beatDur));
          const pos = frac < 0.25 ? 3 : Math.min(3, Math.floor(frac * 4));
          slots[pos] = {
            text: formatThaiCellOctave(n.syllable, n.octave),
            idx: itemIdxByNoteIdx[n.index] ?? null,
          };
        } else if (notes.length === 2) {
          slots[1] = {
            text: formatThaiCellOctave(notes[0].syllable, notes[0].octave),
            idx: itemIdxByNoteIdx[notes[0].index] ?? null,
          };
          slots[3] = {
            text: formatThaiCellOctave(notes[1].syllable, notes[1].octave),
            idx: itemIdxByNoteIdx[notes[1].index] ?? null,
          };
        } else if (notes.length === 3) {
          for (let k = 0; k < 3; k++) {
            slots[k + 1] = {
              text: formatThaiCellOctave(notes[k].syllable, notes[k].octave),
              idx: itemIdxByNoteIdx[notes[k].index] ?? null,
            };
          }
        } else if (notes.length >= 4) {
          for (let k = 0; k < 4; k++) {
            slots[k] = {
              text: formatThaiCellOctave(notes[k].syllable, notes[k].octave),
              idx: itemIdxByNoteIdx[notes[k].index] ?? null,
            };
          }
        }
        rooms.push({ tokens: slots });
      });
    }
  } else {
    // Manual / unbarred items: pack into 4-subbeat rooms using each item's beat duration
    const subbeats: { text: string; idx: number | null }[] = [];
    items.forEach((item, idx) => {
      if (!isNoteOrRest(item)) return;
      const steps = Math.max(1, Math.round((Number(item.dur) || 1) * 2));
      const label = item.type === "rest" ? "." : midiToThaiNote(item.midi);
      for (let k = 0; k < steps - 1; k++) subbeats.push({ text: ".", idx: null });
      subbeats.push({ text: label, idx: item.type === "rest" ? null : idx });
    });
    const totalRooms = Math.max(8, Math.ceil(subbeats.length / 4));
    for (let r = 0; r < totalRooms; r++) {
      const tokens: { text: string; idx: number | null }[] = [];
      for (let s = 0; s < 4; s++) {
        tokens.push(subbeats[r * 4 + s] ?? { text: ".", idx: null });
      }
      rooms.push({ tokens });
    }
  }

  // Pad to a complete 8-room row
  const paddedTotal = Math.max(8, Math.ceil(rooms.length / 8) * 8);
  while (rooms.length < paddedTotal) {
    rooms.push({
      tokens: [
        { text: ".", idx: null },
        { text: ".", idx: null },
        { text: ".", idx: null },
        { text: ".", idx: null },
      ],
    });
  }

  let html = `<div class="thai-std-table" role="grid" aria-label="Thai 8-room notation table">`;
  for (let i = 0; i < rooms.length; i += 8) {
    html += `<div class="thai-std-row" role="row">`;
    for (let c = 0; c < 8; c++) {
      const room = rooms[i + c];
      const firstIdx = room.tokens.find((tk) => tk.idx !== null)?.idx ?? null;
      const inner = room.tokens
        .map((tk) =>
          tk.idx !== null
            ? `<span class="thai-sub thai-cell" data-idx="${tk.idx}">${escapeXml(tk.text)}</span>`
            : `<span class="thai-sub is-dot">${escapeXml(tk.text)}</span>`,
        )
        .join("");
      html += `<div class="thai-std-cell" role="gridcell"${firstIdx !== null ? ` data-room-idx="${firstIdx}"` : ""}>${inner}</div>`;
    }
    html += `</div>`;
  }
  html += `</div>`;
  grid.innerHTML = html;
}

function renderUnifiedStamps(
  items: readonly CompositionItem[],
  onDeleteItem: ((id: string) => void) | undefined,
  onAuditionItem: ((item: CompositionItem) => void) | undefined,
  t: Translator,
): void {
  const row = byId("scoreStampsRow");
  if (!row) return;

  if (!items.length) {
    row.innerHTML = `<span style="font-size:13px;color:var(--text-3)">${escapeXml(t("scoreNoItems"))}</span>`;
    return;
  }

  row.innerHTML = "";
  items.forEach((item, idx) => {
    const chip = document.createElement("div");
    chip.className = "stamp-chip" + (item.type === "chord" ? " is-chord" : "");
    chip.dataset.idx = String(idx);

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.style.cssText =
      "font-weight:inherit;color:inherit;padding:2px 4px;";
    playBtn.textContent =
      item.type === "chord"
        ? item.chord
        : item.type === "rest"
          ? "𝄽"
          : `${midiToThaiNote(item.midi)} (${midiToName(item.midi)})`;
    playBtn.addEventListener("click", () => {
      if (onAuditionItem) onAuditionItem(item);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "stamp-del";
    delBtn.setAttribute("aria-label", t("btnCancel"));
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => {
      if (onDeleteItem) onDeleteItem(item.id);
    });

    chip.appendChild(playBtn);
    chip.appendChild(delBtn);
    row.appendChild(chip);
  });
}

function renderPhinTab(
  items: readonly CompositionItem[],
  tuningId: PhinTuningId | string,
): void {
  const box = byId("phinTabBox");
  if (!box) return;

  const tuning = resolveTuning(tuningId);
  const labels = tuning.strings.map(
    (m, i) => `S${i + 1} (${midiToName(m).padEnd(2, " ")}) |`,
  );
  const lines: [string[], string[], string[]] = [[], [], []];

  const notes = items.filter(isNoteOrRest);
  if (!notes.length) {
    box.textContent = labels
      .map((l) => `${l}------------------------------------------------`)
      .join("\n");
    return;
  }

  notes.slice(0, 18).forEach((item, nIdx) => {
    if (item.type === "rest") {
      lines[0].push("---");
      lines[1].push("---");
      lines[2].push("---");
    } else {
      const pos: PhinFretPosition =
        typeof item.stringIdx === "number" && typeof item.fret === "number"
          ? { stringIdx: item.stringIdx, fret: item.fret }
          : findBestPhinFret(item.midi, tuningId);
      for (let s = 0; s < 3; s++) {
        if (s === pos.stringIdx) {
          const fStr = String(pos.fret).padStart(1, "-");
          lines[s].push(fStr.length === 1 ? `-${fStr}-` : `${fStr}-`);
        } else {
          lines[s].push("---");
        }
      }
    }
    if ((nIdx + 1) % 4 === 0) {
      lines[0].push("|");
      lines[1].push("|");
      lines[2].push("|");
    }
  });

  box.textContent = labels
    .map((l, s) => l + lines[s].join("") + "-")
    .join("\n");
}

function renderFretboard(
  tuningId: PhinTuningId | string,
  scaleLockId: ScaleLockId | string,
  onFretClick: ((position: PhinFretPosition) => void) | undefined,
  t: Translator,
): void {
  const grid = byId("phinFretboardGrid");
  if (!grid) return;

  const tuning = resolveTuning(tuningId);
  const lock = SCALE_LOCKS[scaleLockId as ScaleLockId] ?? null;
  const strLabels = [
    t("scoreString1"),
    t("scoreString2"),
    t("scoreString3"),
  ];

  grid.innerHTML = "";

  // Header row (fret 0..12).
  const corner = document.createElement("div");
  corner.className = "fret-head-cell";
  corner.textContent = String(tuningId);
  grid.appendChild(corner);

  for (let f = 0; f <= 12; f++) {
    const cell = document.createElement("div");
    cell.className = "fret-head-cell";
    cell.textContent = f === 0 ? "OPEN" : `F${f}`;
    grid.appendChild(cell);
  }

  // Three string rows.
  tuning.strings.forEach((openMidi, sIdx) => {
    const lbl = document.createElement("div");
    lbl.className = "fret-string-label";
    lbl.textContent = `${strLabels[sIdx]} ${midiToName(openMidi)}`;
    grid.appendChild(lbl);

    for (let f = 0; f <= 12; f++) {
      const midi = openMidi + f;
      const pc = ((midi % 12) + 12) % 12;
      const inScale = !lock || lock.pcs.includes(pc);
      const isRoot = lock ? pc === lock.root : pc === 9;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fret-btn";
      if (isRoot && inScale) btn.classList.add("is-root");
      else if (lock && inScale) btn.classList.add("in-scale");
      if (lock && !inScale) {
        btn.classList.add("locked-out");
        btn.disabled = true;
      }
      btn.innerHTML = `<span>${escapeXml(midiToThaiNote(midi))}</span><span class="fret-sub">${midiToName(midi)}</span>`;
      btn.addEventListener("click", () => {
        if (onFretClick) onFretClick({ midi, stringIdx: sIdx, fret: f });
      });
      grid.appendChild(btn);
    }
  });
}

/** Paint the `.playing` state for a composition index and move the cursor. */
export function highlightPlaybackIndex(idx: number): void {
  document
    .querySelectorAll(".playing")
    .forEach((el) => el.classList.remove("playing"));
  document
    .querySelectorAll(`[data-idx="${idx}"]`)
    .forEach((el) => el.classList.add("playing"));

  const svgTarget = document.querySelector<SVGElement>(
    `#unifiedStaffSvg .svg-item[data-idx="${idx}"]`,
  );
  const playhead = byId<SVGLineElement>("scorePlayheadLine");
  if (svgTarget && playhead) {
    const x = svgTarget.getAttribute("data-x");
    if (x) {
      playhead.setAttribute("x1", x);
      playhead.setAttribute("x2", x);
      playhead.style.display = "block";
    }
  }
}

/**
 * Build the on-screen piano and the note/chord pads.
 *
 * `t` is accepted for signature parity with the score renderer; the pads only
 * display note names and chord symbols, so nothing needs translating today.
 */
export function buildPianoAndPad(
  onNoteClick: (midi: number) => void,
  onChordClick: (chord: string) => void,
  t?: Translator,
): void {
  void t;

  const piano = byId("pianoKeysWrap");
  if (piano) {
    piano.innerHTML = "";
    PIANO_LAYOUT.forEach((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "piano-key" + (p.sharp ? " is-sharp" : "");
      btn.dataset.midi = String(p.midi);
      btn.dataset.key = p.key;
      btn.setAttribute("aria-label", `${midiToThaiNote(p.midi)} (${p.key})`);
      btn.innerHTML = `<span>${escapeXml(midiToThaiNote(p.midi))}</span><span class="pk-sub">${midiToName(p.midi)} · ${p.key}</span>`;
      btn.addEventListener("click", () => onNoteClick(p.midi));
      piano.appendChild(btn);
    });
  }

  const notePad = byId("melodyPadNotes");
  if (notePad) {
    notePad.innerHTML = "";
    PAD_NOTES.forEach((n) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pad-btn";
      btn.dataset.key = n.key;
      btn.textContent = `${midiToThaiNote(n.midi)} (${n.key})`;
      btn.addEventListener("click", () => onNoteClick(n.midi));
      notePad.appendChild(btn);
    });
  }

  const chordPad = byId("melodyPadChords");
  if (chordPad) {
    chordPad.innerHTML = "";
    PAD_CHORDS.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pad-btn chord-btn";
      btn.dataset.key = c.key;
      btn.textContent = `${c.chord} (${c.key})`;
      btn.addEventListener("click", () => onChordClick(c.chord));
      chordPad.appendChild(btn);
    });
  }
}

/** Minimal XML/SVG entity escaping for text injected through `innerHTML`. */
export function escapeXml(str: string | number | null | undefined): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
