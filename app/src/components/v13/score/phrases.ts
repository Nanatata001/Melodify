import type { ScoreEntry } from './score-model';

/** `from`/`to` index the sorted notes (`to` exclusive); times are seconds on the score clock. */
export type Phrase = { from: number; to: number; startSec: number; endSec: number };

const MIN_NOTES = 4;
const MAX_NOTES = 16;
const GOOD_LENGTH = 8;
const NECK_JUMP = 5;
/** Notes this close together are one strum and are never split. */
const STRUM_MS = 30;

export const phraseNotes = (entries: readonly ScoreEntry[]) =>
  entries.filter(({ item }) => item.type === 'note').sort((a, b) => a.startMs - b.startMs);

const midiOf = ({ item }: ScoreEntry) => (item.type === 'note' ? item.midi : 0);
const neckJump = (a: ScoreEntry, b: ScoreEntry) => (a.note?.fret && b.note?.fret ? Math.abs(a.note.fret - b.note.fret) : 0);
export const isOnset = (notes: readonly ScoreEntry[], i: number) => i > 0 && i < notes.length && notes[i].startMs - notes[i - 1].startMs >= STRUM_MS;

/** Where a player would breathe: after a long note or rest, at a jump on the neck, on a bar line, where the tune turns. */
function autoCuts(notes: readonly ScoreEntry[], barMs: number): number[] {
  const steps = notes.slice(1).map((n, i) => n.startMs - notes[i].startMs);
  const real = steps.filter((ms) => ms >= STRUM_MS).sort((a, b) => a - b);
  const typical = real[real.length >> 1] ?? 1;
  const cuts: number[] = [];
  let from = 0;
  while (from < notes.length - 1) {
    let at = -1;
    let best = -Infinity;
    let strong = false;
    for (let i = from + 1; i <= Math.min(from + MAX_NOTES, notes.length - 1) && !strong; i++) {
      const pause = steps[i - 1] / typical;
      if (!isOnset(notes, i) || (Math.min(i - from, notes.length - i) < MIN_NOTES && pause < 4)) continue;
      const turn = i > 1 && (midiOf(notes[i]) - midiOf(notes[i - 1])) * (midiOf(notes[i - 1]) - midiOf(notes[i - 2])) < 0;
      const intoBar = (notes[i].startMs + STRUM_MS) % barMs;
      const score = Math.min(4, pause) + (neckJump(notes[i - 1], notes[i]) >= NECK_JUMP ? 1 : 0)
        + (intoBar < STRUM_MS * 2 ? 0.5 : 0) + (turn ? 0.25 : 0) - Math.abs(i - from - GOOD_LENGTH) * 0.05;
      strong = pause >= 2.5;
      if (strong || score > best) { best = score; at = i; }
    }
    if (!strong && notes.length - from <= MAX_NOTES) break;
    if (at < 0) { from += MAX_NOTES; continue; }
    cuts.push(at);
    from = at;
  }
  return cuts;
}

/** Split sorted notes into phrases. `cutIds` are the user's own phrase starts; without them the split is automatic. */
export function splitPhrases(notes: readonly ScoreEntry[], bpm: number, cutIds?: readonly string[]): Phrase[] {
  if (!notes.length) return [];
  const beatMs = 60000 / (bpm > 0 ? bpm : 108);
  const own = cutIds && notes.flatMap(({ item }, i) => (i && cutIds.includes(item.id) ? [i] : []));
  // Ids that no longer exist (the song was transcribed again) mean the saved split is for other notes.
  const cuts = own && (own.length || !cutIds.length) ? own : autoCuts(notes, beatMs * 4);
  return [0, ...cuts].map((from, i) => {
    const to = cuts[i] ?? notes.length;
    const lastEnd = Math.max(...notes.slice(from, to).map((n) => n.endMs));
    // Loop up to the next phrase so the pulse holds, but not through a long interlude.
    const end = to < notes.length ? Math.min(notes[to].startMs, lastEnd + beatMs) : lastEnd;
    return { from, to, startSec: notes[from].startMs / 1000, endSec: end / 1000 };
  });
}

export function phraseAt(phrases: readonly Phrase[], sec: number) {
  return Math.max(0, phrases.findLastIndex((p) => p.startSec <= sec + 1e-3));
}

const TECHNIQUES = ['hammerOn', 'pullOff', 'slide', 'tremolo', 'vibrato'] as const;

/** Facts for the "how to play" card, read from the notes only: nothing here is guessed. */
export function phraseGuide(notes: readonly ScoreEntry[]) {
  const items = notes.flatMap(({ item }) => (item.type === 'note' ? [item] : []));
  const placed = notes.flatMap(({ note }) => (note?.fret != null && note.string != null ? [{ fret: note.fret, string: note.string }] : []));
  const fretted = placed.filter(({ fret }) => fret > 0).map(({ fret }) => fret);
  let shift: [number, number] | null = null;
  fretted.forEach((fret, i) => {
    const jump = i ? Math.abs(fret - fretted[i - 1]) : 0;
    if (jump >= NECK_JUMP && jump > (shift ? Math.abs(shift[1] - shift[0]) : 0)) shift = [fretted[i - 1], fret];
  });
  const tags = items.map((it) => [it.tag === 'h', it.tag === 'p', !!it.slide, !!it.tremolo, it.tag === '~']);
  const midis = items.map((it) => it.midi);
  const [first, last, high, low] = [midis[0], midis[midis.length - 1], Math.max(...midis), Math.min(...midis)];
  const motion = high - Math.max(first, last) >= 3 && high - Math.max(first, last) >= Math.min(first, last) - low ? 'arch'
    : Math.min(first, last) - low >= 3 ? 'valley' : last - first >= 3 ? 'up' : first - last >= 3 ? 'down' : 'level';
  return {
    frets: fretted.length ? [Math.min(...fretted), Math.max(...fretted)] as const : null,
    strings: [...new Set(placed.map(({ string }) => string))].sort((a, b) => a - b),
    shift: shift as [number, number] | null,
    motion: motion as 'arch' | 'valley' | 'up' | 'down' | 'level',
    techniques: TECHNIQUES.map((key, k) => [key, tags.filter((tag) => tag[k]).length] as const).filter(([, n]) => n),
    unplaced: notes.length - placed.length,
    unsure: items.filter((it) => it.unsure).length,
  };
}
