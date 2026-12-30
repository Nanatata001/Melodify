/**
 * Horizontal layout of the 5-line staff. Onsets snap to a 16th-note grid in 4/4, so the notes of a
 * strum share one column; every beat gets room for its densest run, so beats line up and read as units.
 */
import type { ScoreEntry } from './score-model';

export const SLOTS_PER_BAR = 16;
const NOTE_VALUES = [16, 12, 8, 6, 4, 3, 2, 1];
const REST_SIZES = [16, 8, 4, 2, 1];
const MIN_COL = 28; // closest neighbouring columns before heads and Thai labels collide
const MIN_BEAT = 44;
const BAR_LEAD = 22; // room after a barline for an accidental
const RIGHT = 25;
export const FIRST_LEFT = 96; // clef and time signature
const LATER_LEFT = 74; // clef only
const MAX_BARS = 4;

export const slotMs = (bpm: number) => 15000 / (bpm > 0 ? bpm : 108);
export const slotOf = (ms: number, bpm: number) => Math.max(0, Math.round(ms / slotMs(bpm)));
const barEnd = (slot: number) => (Math.floor(slot / SLOTS_PER_BAR) + 1) * SLOTS_PER_BAR;
/** Longest written value, in 16ths, that fits in `slots`. */
const noteValue = (slots: number) => NOTE_VALUES.find((v) => v <= slots) ?? 1;
const midiOf = ({ item }: ScoreEntry) => (item.type === 'note' ? item.midi : 0);
const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);

export interface StaffColumn {
  /** 16th-note index from the start of the piece */
  slot: number;
  /** written length in 16ths: 16 whole … 1 sixteenth; 12, 6 and 3 are dotted */
  value: number;
  /** notes sounding together, highest first; empty for a rest */
  notes: ScoreEntry[];
  /** the same notes still sounding from the column before, joined to it by ties */
  tied?: boolean;
  /** the user's rest item when this rest came from one */
  rest?: ScoreEntry;
}

export interface PlacedColumn extends StaffColumn {
  x: number;
  bar: number;
}

export interface StaffSystemLayout {
  index: number;
  /** SVG width; wider than asked only when one bar cannot fit */
  width: number;
  /** `beats`: where each of the four beats starts */
  bars: { index: number; left: number; right: number; beats: number[] }[];
  columns: PlacedColumn[];
  chords: { entry: ScoreEntry; x: number }[];
}

/**
 * Notes and rests in time order. A note reads until the next onset unless a beat of silence follows; a length no single
 * note can show (over a barline, or 2.5 beats) is written as tied notes.
 */
export function staffColumns(entries: readonly ScoreEntry[], bpm: number): StaffColumn[] {
  const unit = slotMs(bpm);
  const groups = new Map<number, ScoreEntry[]>();
  let lastBarEnd = SLOTS_PER_BAR;
  for (const entry of entries) {
    const slot = slotOf(entry.startMs, bpm);
    // A recorded note that runs a hair past a barline is written to it.
    lastBarEnd = Math.max(lastBarEnd, barEnd(Math.max(slot, slotOf(entry.endMs, bpm) - 2)));
    if (entry.item.type !== 'chord') groups.set(slot, [...(groups.get(slot) ?? []), entry]);
  }
  const slots = [...groups.keys()].sort((a, b) => a - b);
  const columns: StaffColumn[] = [];
  const rests = (from: number, to: number) => {
    for (let s = from; s < to;) {
      const size = REST_SIZES.find((n) => s % n === 0 && s + n <= to) ?? 1;
      columns.push({ slot: s, value: size, notes: [] });
      s += size;
    }
  };
  rests(0, slots[0] ?? lastBarEnd);
  slots.forEach((slot, i) => {
    const group = groups.get(slot)!;
    const notes = group.filter(({ item }) => item.type === 'note').sort((a, b) => midiOf(b) - midiOf(a));
    const heard = slot + Math.max(1, Math.round(Math.max(...group.map((e) => e.endMs - e.startMs)) / unit));
    const sounding = heard === barEnd(slot) + 1 && heard - slot > 1 ? heard - 1 : heard;
    const next = slots[i + 1] ?? lastBarEnd;
    const silent = next - sounding >= 4;
    const end = silent ? sounding : sounding <= barEnd(slot) ? Math.min(barEnd(slot), next) : next;
    for (let at = slot; at < end;) {
      const value = noteValue(Math.min(barEnd(at), end) - at);
      columns.push({ slot: at, value, notes, rest: notes.length ? undefined : group[0], ...(notes.length > 0 && at > slot && { tied: true }) });
      at += value;
    }
    rests(end, next);
  });
  return columns;
}

/** Bars packed into lines of at most four; full lines are justified to `width`. `blankBar` leaves an empty bar to write on in. */
export function layoutStaffSystems(entries: readonly ScoreEntry[], bpm: number, width: number, blankBar = false): StaffSystemLayout[] {
  const columns = staffColumns(entries, bpm);
  const barCount = Math.floor(columns[columns.length - 1].slot / SLOTS_PER_BAR) + (blankBar && entries.length ? 2 : 1);
  const byBar = Array.from({ length: barCount }, () => [] as StaffColumn[]);
  for (const column of columns) byBar[Math.floor(column.slot / SLOTS_PER_BAR)].push(column);
  const chordsByBar = Array.from({ length: barCount }, () => [] as { entry: ScoreEntry; slot: number }[]);
  for (const entry of entries) {
    if (entry.item.type !== 'chord') continue;
    const slot = slotOf(entry.startMs, bpm);
    chordsByBar[Math.min(barCount - 1, Math.floor(slot / SLOTS_PER_BAR))].push({ entry, slot });
  }
  const beatWidths = byBar.map((bar) => [0, 1, 2, 3].map((beat) => {
    const subs = [...new Set(bar.filter(({ slot }) => Math.floor((slot % SLOTS_PER_BAR) / 4) === beat).map(({ slot }) => slot % 4))]
      .sort((a, b) => a - b);
    return subs.reduce((w, sub, i) => Math.max(w, (MIN_COL * 4) / ((subs[i + 1] ?? 4) - sub)), MIN_BEAT);
  }));
  const barWidth = (bar: number) => BAR_LEAD + sum(beatWidths[bar]);
  const leftOf = (system: number) => (system === 0 ? FIRST_LEFT : LATER_LEFT);

  const lines: number[][] = [];
  for (let bar = 0; bar < barCount; bar++) {
    const line = lines[lines.length - 1];
    const room = width - RIGHT - leftOf(lines.length - 1);
    if (line && line.length < MAX_BARS && sum(line.map(barWidth)) + barWidth(bar) <= room) line.push(bar);
    else lines.push([bar]);
  }

  return lines.map((line, index) => {
    const room = width - RIGHT - leftOf(index);
    const total = sum(line.map(barWidth));
    const lead = BAR_LEAD * line.length;
    // Justify every line except a short last one.
    const stretch = total < room && (index < lines.length - 1 || total > room * 0.7) ? (room - lead) / (total - lead) : 1;
    let x = leftOf(index);
    const bars: StaffSystemLayout['bars'] = [];
    const placed: PlacedColumn[] = [];
    const chords: StaffSystemLayout['chords'] = [];
    for (const bar of line) {
      const beats = beatWidths[bar].map((w) => w * stretch);
      const starts = beats.map((_, k) => x + BAR_LEAD + sum(beats.slice(0, k)));
      const right = x + BAR_LEAD + sum(beats);
      const xAt = (slot: number) => {
        const beat = Math.floor((slot % SLOTS_PER_BAR) / 4);
        return starts[beat] + ((slot % 4) / 4) * beats[beat];
      };
      for (const column of byBar[bar]) {
        const wholeRest = column.value === SLOTS_PER_BAR && !column.notes.length;
        placed.push({ ...column, bar, x: wholeRest ? (x + right) / 2 : xAt(column.slot) });
      }
      for (const { entry, slot } of chordsByBar[bar]) chords.push({ entry, x: xAt(slot) });
      bars.push({ index: bar, left: x, right, beats: starts });
      x = right;
    }
    return { index, width: Math.max(width, x + RIGHT), bars, columns: placed, chords };
  });
}

/** The 16th-note slot under a press: the notes there, else the nearest beat of that bar (or half beat or 16th, for shorter notes). */
export function slotAtX({ bars, columns }: StaffSystemLayout, x: number, noteBeats: number): number {
  const near = columns.find((column) => column.notes.length > 0 && !column.tied && Math.abs(column.x - x) <= MIN_COL / 2);
  if (near) return near.slot;
  const bar = bars.find(({ right }) => x < right) ?? bars[bars.length - 1];
  const beat = Math.max(0, bar.beats.filter((start) => start <= x).length - 1);
  const from = bar.beats[beat];
  const inBeat = Math.max(0, (x - from) / ((bar.beats[beat + 1] ?? bar.right) - from));
  const step = noteBeats < 0.5 ? 1 : noteBeats < 1 ? 2 : 4;
  return bar.index * SLOTS_PER_BAR + Math.min(SLOTS_PER_BAR - step, Math.round(((beat + inBeat) * 4) / step) * step);
}

/** Runs of notes shorter than a beat inside one beat; each run of two or more shares a beam. */
export function beamGroups<C extends StaffColumn>(columns: readonly C[]): C[][] {
  const groups: C[][] = [];
  let run: C[] = [];
  let runBeat = -1;
  const flush = () => {
    if (run.length > 1) groups.push(run);
    run = [];
  };
  for (const column of columns) {
    const beat = Math.floor(column.slot / 4);
    const beamable = column.notes.length > 0 && column.value < 4;
    if (!beamable || beat !== runBeat) flush();
    if (beamable) {
      run.push(column);
      runBeat = beat;
    }
  }
  flush();
  return groups;
}
