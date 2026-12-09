/** Pure helpers that compute the next Note for the note editor panel. */
import { INSTR, TAG_TH, doMidi, maxFret, noteName, oct, openStrings, outOfScale, pc, validString, type Instrument, type Note, type Tag } from './music';
import { beatToMs, buildTimeMap, msPerBeat, noteEndMs, noteStartMs, quarterBeatAt } from './time-map';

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

/** Tremolo fields for a note whose tremolo the player just removed. */
const TREMOLO_OFF = { tremolo: false, tremoloBy: 'user' as const, tremoloUnsure: false, tremoloRateHz: undefined };
/** Tag fields for a note whose h/p the player just removed (a tremolo note is re-plucked, never slurred). */
const TAG_OFF = { tag: null, tagUnsure: false, tagBy: 'user' as const };

/**
 * h/p on/off. Adding h/p removes a tremolo on the same note (the sheet cannot show both). Removing the
 * tag may break the note's legato chain; normalizeLegato (run on every edit) repairs the group.
 */
export function toggleTag(n: Note, t: Exclude<Tag, null>): Edit {
  const tag: Tag = n.tag === t ? null : t;
  const tremoloOff = tag && n.tremolo ? TREMOLO_OFF : {};
  return {
    note: { ...n, ...tremoloOff, tag, tagUnsure: false, tagBy: 'user' },
    label: tag ? `ใส่${TAG_TH[t]}` : 'เอาเทคนิคออก',
  };
}

/** Accent (>) on/off. Stored as `accent: true`, absent when off so old data stays identical. */
export function toggleAccent(n: Note): Edit {
  if (n.accent) {
    const { accent: _off, ...rest } = n;
    return { note: rest, label: 'เอาเน้นออก' };
  }
  return { note: { ...n, accent: true }, label: 'ใส่เน้น' };
}

/** Vibrato (~) on/off. Set by the player, so it is no longer a guess. */
export function toggleVib(n: Note): Edit {
  const vib = !n.vib;
  return { note: { ...n, vib, vibUnsure: false, tagBy: 'user' }, label: vib ? 'ใส่สั่นสาย' : 'เอาสั่นสายออก' };
}

/**
 * Tremolo (/// กรอปิ๊ก) on/off. Set by the player, so it is no longer an AI guess. Turning it on
 * removes an h/p on the same note (a tremolo note is re-plucked, not slurred).
 */
export function toggleTremolo(n: Note): EditResult {
  const tremolo = !n.tremolo;
  if (tremolo) {
    return {
      note: {
        ...n,
        ...(n.tag ? TAG_OFF : {}),
        tremolo: true,
        tremoloBy: 'user',
        tremoloUnsure: false,
        tremoloRateHz: n.tremoloRateHz ?? 12,
      },
      label: 'ใส่กรอปิ๊ก',
    };
  }
  return {
    note: { ...n, ...TREMOLO_OFF },
    label: 'ถอดกรอปิ๊ก',
  };
}

/** Set tremolo stroke speed in Hz (e.g. 8, 12, 16) and mark tremolo active by user (clears h/p). */
export function setTremoloRate(n: Note, rateHz: number): EditResult {
  const rate = Number.isFinite(rateHz) ? Math.max(6, Math.min(20, rateHz)) : 12;
  return {
    note: {
      ...n,
      ...(n.tag ? TAG_OFF : {}),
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
export function shiftBeats(n: Note, beats: number, bpm: number, totalBeats: number, beatTimesMs?: readonly number[]): Note {
  const beat = Math.max(0, Math.min(totalBeats - n.dur, n.beat + beats));
  // with a detected beat grid (tempo drifts) a beat is not a fixed number of ms: measure on the grid
  const grid = beatTimesMs ? buildTimeMap([], bpm, totalBeats, beatTimesMs) : null;
  const d = grid?.usesBeatGrid ? beatToMs(grid, beat) - beatToMs(grid, n.beat) : (beat - n.beat) * msPerBeat(bpm);
  const s0 = noteStartMs(n, bpm);
  const e0 = noteEndMs(n, bpm);
  return { ...n, beat, startMs: Math.max(0, s0 + d), endMs: Math.max(1, e0 + d) };
}

/**
 * Fine nudge by `ms` (±20 ms buttons): only startMs/endMs move; `beat` is recomputed from the new
 * time through the other notes' time map, rounded to a quarter beat.
 */
export function shiftMs(n: Note, ms: number, all: Note[], bpm: number, totalBeats: number, beatTimesMs?: readonly number[]): Note {
  const s0 = noteStartMs(n, bpm);
  const d = Math.max(-s0, ms);
  const startMs = s0 + d;
  const endMs = noteEndMs(n, bpm) + d;
  const map = buildTimeMap(all.filter((x) => x.id !== n.id), bpm, totalBeats, beatTimesMs);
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

/** Rapid legato clusters drawn compressed on the sheet hold 2–4 notes (server-result packing). */
const MAX_CLUSTER = 4;
const isSlur = (n: Note) => n.tag === 'h' || n.tag === 'p';
const partOf = (n: Note) => n.part ?? null;
/** A note of the same line that would sound between two legato members (an octave pair is not one). */
const breaksChain = (n: Note, member: Note) => n.voiceRole !== 'pair' && partOf(n) === partOf(member);

/** Split one group's members (in time order) into runs that can still be played as one legato chain. */
function legatoRuns(memberIdx: number[], sorted: Note[]): number[][] {
  const runs: number[][] = [];
  for (const idx of memberIdx) {
    const cur = runs.at(-1);
    const prevIdx = cur?.at(-1);
    const n = sorted[idx];
    const joins = prevIdx !== undefined
      && isSlur(n)
      && n.s === sorted[prevIdx].s
      && !sorted.slice(prevIdx + 1, idx).some((x) => x.legatoGroupId !== n.legatoGroupId && breaksChain(x, n));
    if (cur && joins) cur.push(idx);
    else runs.push([idx]);
  }
  return runs;
}

/**
 * Repair legato groups after an edit (pure: changed notes are new objects, others keep identity).
 * A group is re-split into runs that are still one chain in time order: every follower keeps an h/p,
 * stays on the previous member's string, and no other melody note of its line sits in between.
 * Runs of one note lose legatoGroupId/legatoCluster; a second valid run gets a fresh group id; a
 * run longer than a cluster (2–4) keeps its group but is no longer drawn as a compressed cluster.
 */
export function normalizeLegato(notes: Note[]): Note[] {
  if (!notes.some((n) => n.legatoGroupId != null)) return notes;
  const order = notes.map((_, i) => i).sort((a, b) =>
    notes[a].beat - notes[b].beat || (notes[a].startMs ?? 0) - (notes[b].startMs ?? 0) || a - b);
  const sorted = order.map((i) => notes[i]);
  const groups = new Map<number, number[]>();
  sorted.forEach((n, idx) => {
    if (n.legatoGroupId == null) return;
    groups.set(n.legatoGroupId, [...(groups.get(n.legatoGroupId) ?? []), idx]);
  });

  let nextGid = Math.max(...groups.keys()) + 1;
  const patch = new Map<number, { legatoGroupId?: number; legatoCluster?: boolean }>();
  for (const [gid, memberIdx] of groups) {
    let kept = 0;
    for (const run of legatoRuns(memberIdx, sorted)) {
      if (run.length < 2) {
        patch.set(run[0], { legatoGroupId: undefined, legatoCluster: undefined });
        continue;
      }
      const runGid = kept++ === 0 ? gid : nextGid++;
      const cluster = run.length <= MAX_CLUSTER;
      for (const idx of run) {
        const n = sorted[idx];
        const wantCluster = n.legatoCluster && cluster ? true : undefined;
        if (n.legatoGroupId !== runGid || n.legatoCluster !== wantCluster) {
          patch.set(idx, { legatoGroupId: runGid, legatoCluster: wantCluster });
        }
      }
    }
  }
  if (!patch.size) return notes;

  const out = [...notes];
  for (const [idx, p] of patch) {
    const next: Note = { ...sorted[idx] };
    delete next.legatoGroupId;
    delete next.legatoCluster;
    if (p.legatoGroupId !== undefined) next.legatoGroupId = p.legatoGroupId;
    if (p.legatoCluster) next.legatoCluster = true;
    out[order[idx]] = next;
  }
  return out;
}

export function stringCount(instrument: Instrument): number {
  return INSTR[instrument].strings;
}

