/** Pure helpers that compute the next Note for the note editor panel. */
import { INSTR, doMidi, maxFret, noteName, oct, openStrings, outOfScale, pc, validString, type Instrument, type Note, type Tag } from './music';
import { buildTimeMap, msPerBeat, noteEndMs, noteStartMs, quarterBeatAt } from './time-map';

export type Edit = { note: Note; label: string };
export type EditResult = Edit;

/** Quick syllable chips: ด ร ม ฟ ซ ล ท (pitch classes within an octave). */
export const SYL_PCS = [0, 2, 4, 5, 7, 9, 11] as const;
export const DUR_CHOICES: readonly { dur: number; label: string }[] = [
  { dur: 0.25, label: '¼' },
  { dur: 0.5, label: '½' },
  { dur: 1, label: '1' },
  { dur: 2, label: '2' },
];

/** Move to `midi`, keeping the string when it can still play it, else the nearest playable string. */
export function withMidi(n: Note, midi: number, strings = 3): Note {
  const next = { ...n, midi, unsure: false, scaleOk: false };
  if (validString(midi, next.s) && next.s <= strings) return next;
  const ok = Object.keys(openStrings()).map(Number).filter((s) => s <= strings && validString(midi, s));
  if (ok.length) next.s = ok.reduce((a, b) => (Math.abs(b - n.s) < Math.abs(a - n.s) ? b : a));
  return next;
}

export function shiftSemitones(n: Note, delta: number, strings = 3): Edit {
  const note = withMidi(n, n.midi + delta, strings);
  return { note, label: `เปลี่ยนเป็น ${noteName(note)}` };
}

export function setSyllable(n: Note, pcValue: number, strings = 3): Edit {
  const note = withMidi(n, doMidi() + oct(n.midi) * 12 + pcValue, strings);
  return { note, label: `เปลี่ยนเป็น ${noteName(note)}` };
}

/** octave: -1 ต่ำ, 0 กลาง, 1 สูง */
export function setOctave(n: Note, octave: number, strings = 3): Edit {
  const note = withMidi(n, doMidi() + octave * 12 + pc(n.midi), strings);
  return { note, label: `เปลี่ยนเป็น ${noteName(note)}` };
}

export function setString(n: Note, s: number, inst: Instrument = 'phin'): Edit | null {
  if (!validString(n.midi, s, inst)) return null;
  return { note: { ...n, s }, label: `ย้ายไปสาย ${s}` };
}

/** Change the physical string and fret together without changing the other note properties. */
export function setGuitarPosition(n: Note, string: number, fret: number): Edit | null {
  const open = openStrings()[string];
  if (open === undefined || !Number.isInteger(fret) || fret < 0 || fret > maxFret()) return null;
  return {
    note: { ...n, s: string, midi: open + fret, unsure: false, scaleOk: false },
    label: `สาย ${string} ช่อง ${fret}`,
  };
}

export function toggleTag(n: Note, t: Exclude<Tag, null>): Edit {
  const tag: Tag = n.tag === t ? null : t;
  return { note: { ...n, tag, tagUnsure: false, tagBy: 'user' }, label: tag ? `ใส่${t === 'h' ? 'ตีขึ้น' : 'ดึงลง'}` : 'เอาเทคนิคออก' };
}

/** Vibrato (~) on/off. Set by the player, so it is no longer a guess. */
export function toggleVib(n: Note): Edit {
  const vib = !n.vib;
  return { note: { ...n, vib, vibUnsure: false, tagBy: 'user' }, label: vib ? 'ใส่สั่นสาย' : 'เอาสั่นสายออก' };
}

/** Tremolo (/// กรอปิ๊ก) on/off. Set by the player, so it is no longer an AI guess. */
export function toggleTremolo(n: Note): EditResult {
  const tremolo = !n.tremolo;
  if (tremolo) {
    return {
      note: {
        ...n,
        tremolo: true,
        tremoloBy: 'user',
        tremoloUnsure: false,
        tremoloRateHz: n.tremoloRateHz ?? 12,
      },
      label: 'ใส่กรอปิ๊ก',
    };
  }
  return {
    note: {
      ...n,
      tremolo: false,
      tremoloBy: 'user',
      tremoloUnsure: false,
      tremoloRateHz: undefined,
    },
    label: 'ถอดกรอปิ๊ก',
  };
}

/** Set tremolo stroke speed in Hz (e.g. 8, 12, 16) and mark tremolo active by user. */
export function setTremoloRate(n: Note, rateHz: number): EditResult {
  const rate = Number.isFinite(rateHz) ? Math.max(6, Math.min(20, rateHz)) : 12;
  return {
    note: {
      ...n,
      tremolo: true,
      tremoloRateHz: rate,
      tremoloBy: 'user',
      tremoloUnsure: false,
    },
    label: `ความเร็วกรอปิ๊ก ${rate}/วิ`,
  };
}

/** New length in beats; a note with real times gets a matching endMs. */
export function setDuration(n: Note, dur: number, bpm: number): Edit {
  const note = { ...n, dur };
  if (n.startMs !== undefined) note.endMs = n.startMs + dur * msPerBeat(bpm);
  return { note, label: `ความยาว ${dur} จังหวะ` };
}

/**
 * Move a note by `beats` on the sheet (SYNC-HP-PLAN: ½-beat buttons). Its real times move by the
 * same amount of time, beats × 60000 / bpm.
 */
export function shiftBeats(n: Note, beats: number, bpm: number, totalBeats: number): Note {
  const beat = Math.max(0, Math.min(totalBeats - n.dur, n.beat + beats));
  const d = (beat - n.beat) * msPerBeat(bpm);
  const s0 = noteStartMs(n, bpm);
  const e0 = noteEndMs(n, bpm);
  return { ...n, beat, startMs: Math.max(0, s0 + d), endMs: Math.max(1, e0 + d) };
}

/**
 * Fine nudge by `ms` (±20 ms buttons): only startMs/endMs move; `beat` is recomputed from the new
 * time through the other notes' time map, rounded to a quarter beat.
 */
export function shiftMs(n: Note, ms: number, all: Note[], bpm: number, totalBeats: number): Note {
  const s0 = noteStartMs(n, bpm);
  const d = Math.max(-s0, ms);
  const startMs = s0 + d;
  const endMs = noteEndMs(n, bpm) + d;
  const map = buildTimeMap(all.filter((x) => x.id !== n.id), bpm, totalBeats);
  const beat = Math.min(totalBeats - Math.min(n.dur, totalBeats), quarterBeatAt(map, startMs));
  return { ...n, startMs, endMs, beat };
}

/** Player confirms the AI was right: clears unsure / tagUnsure / vibUnsure / tremoloUnsure and accepts an out-of-scale pitch. */
export function confirmOk(n: Note): Edit {
  const marked = !!n.tag || !!n.vib;
  return {
    note: {
      ...n,
      unsure: false,
      tagUnsure: false,
      vibUnsure: false,
      tremoloUnsure: false,
      ...(marked ? { tagBy: 'user' as const } : {}),
      ...(n.tremolo ? { tremoloBy: 'user' as const } : {}),
      ...(outOfScale(n) ? { scaleOk: true } : {}),
    },
    label: 'ยืนยันว่าโน้ตนี้ถูกแล้ว',
  };
}

export function stringCount(instrument: Instrument): number {
  return INSTR[instrument].strings;
}

