/// <reference types="jest" />
import { act, renderHook } from '@testing-library/react-native';

import type { PitchContourEvent, TranscriptionResult } from '@/lib/api';
import { MAX_TREMOLO_STROKES, tremoloInto } from '@/lib/demo-audio';
import { useEditHistory } from '@/lib/edit';
import type { Note } from '@/lib/music';
import { normalizeLegato, setString, setTremoloRate, shiftBeats, toggleTag, toggleTremolo } from '@/lib/note-edit';
import { convertResult, tremoloRateOf } from '@/lib/server-result';

function note(id: number, beat: number, over: Partial<Note> = {}): Note {
  return { id, midi: 64 + id, beat, dur: 0.25, tag: null, tagUnsure: false, unsure: false, s: 1, ...over };
}

/** a (leader) → b (h) → c (p): one cluster on string 1 */
const chain3 = (): Note[] => [
  note(1, 0, { legatoGroupId: 7, legatoCluster: true }),
  note(2, 0.25, { tag: 'h', legatoGroupId: 7, legatoCluster: true }),
  note(3, 0.5, { tag: 'p', legatoGroupId: 7, legatoCluster: true }),
  note(4, 1),
];

const grouped = (ns: Note[]) => ns.filter((n) => n.legatoGroupId != null).map((n) => n.id);

describe('normalizeLegato', () => {
  test('returns the same array when every group is still a valid chain', () => {
    const ns = chain3();
    expect(normalizeLegato(ns)).toBe(ns);
  });

  test('deleting one note of a 2-note group leaves the other note ungrouped', () => {
    const ns = [note(1, 0, { legatoGroupId: 3, legatoCluster: true }), note(2, 0.25, { tag: 'h', legatoGroupId: 3, legatoCluster: true })];
    const out = normalizeLegato(ns.filter((n) => n.id !== 2));
    expect(out).toHaveLength(1);
    expect(out[0].legatoGroupId).toBeUndefined();
    expect(out[0].legatoCluster).toBeUndefined();
    expect(ns[0].legatoGroupId).toBe(3); // input not mutated
  });

  test('untagging the only follower dissolves a 2-note group', () => {
    const ns = [note(1, 0, { legatoGroupId: 3, legatoCluster: true }), note(2, 0.25, { tag: 'h', legatoGroupId: 3, legatoCluster: true })];
    const untagged = toggleTag(ns[1], 'h').note;
    expect(untagged.tag).toBeNull();
    const out = normalizeLegato([ns[0], untagged]);
    expect(grouped(out)).toEqual([]);
    expect(out.every((n) => n.legatoCluster === undefined)).toBe(true);
  });

  test('untagging the last follower of a 3-note chain drops only that note', () => {
    const ns = chain3();
    const out = normalizeLegato(ns.map((n) => (n.id === 3 ? toggleTag(n, 'p').note : n)));
    expect(grouped(out)).toEqual([1, 2]);
    expect(out[0]).toBe(ns[0]); // unchanged notes keep identity
    expect(out[2].legatoCluster).toBeUndefined();
  });

  test('moving a member to another string takes it out of the chain', () => {
    const ns = chain3();
    const moved = setString(ns[2], 3)!.note;
    const out = normalizeLegato(ns.map((n) => (n.id === 3 ? moved : n)));
    expect(grouped(out)).toEqual([1, 2]);
    expect(out[2].s).toBe(3);
    expect(out[2].legatoGroupId).toBeUndefined();
  });

  test('moving a member far away in time dissolves a chain it no longer touches', () => {
    const ns = chain3();
    const far = shiftBeats(ns[1], 8, 120, 16); // b jumps past note 4
    const sorted = ns.map((n) => (n.id === 2 ? far : n)).sort((x, y) => x.beat - y.beat);
    const out = normalizeLegato(sorted);
    // c (p) now follows a directly on the same string, so a–c stays a chain; b, past note 4, leaves it
    expect(grouped(out)).toEqual([1, 3]);
    expect(out.find((n) => n.id === 2)!.legatoGroupId).toBeUndefined();
  });

  test('a melody note of the same line between members splits the group', () => {
    const ns = [
      note(1, 0, { legatoGroupId: 5 }),
      note(9, 0.5),
      note(2, 1, { tag: 'h', legatoGroupId: 5 }),
    ];
    expect(grouped(normalizeLegato(ns))).toEqual([]);
    // an octave pair or another part between them does not break the chain
    const pair = [ns[0], { ...ns[1], voiceRole: 'pair' as const }, ns[2]];
    expect(grouped(normalizeLegato(pair))).toEqual([1, 2]);
    const other = [ns[0], { ...ns[1], part: 2 }, ns[2]];
    expect(grouped(normalizeLegato(other))).toEqual([1, 2]);
  });

  test('a chain split in the middle keeps both halves as separate groups', () => {
    const ns = [
      note(1, 0, { legatoGroupId: 2 }),
      note(2, 0.25, { tag: 'h', legatoGroupId: 2 }),
      note(3, 0.5, { legatoGroupId: 2 }), // re-plucked
      note(4, 0.75, { tag: 'p', legatoGroupId: 2 }),
    ];
    const out = normalizeLegato(ns);
    expect(out[0].legatoGroupId).toBe(2);
    expect(out[1].legatoGroupId).toBe(2);
    expect(out[2].legatoGroupId).toBe(3);
    expect(out[3].legatoGroupId).toBe(3);
  });
});

describe('edit history repairs legato groups on every edit', () => {
  test('deleting a member through apply ungroups the remaining lone note', async () => {
    const initial = [note(1, 0, { legatoGroupId: 4, legatoCluster: true }), note(2, 0.25, { tag: 'p', legatoGroupId: 4, legatoCluster: true })];
    const { result } = await renderHook(() => useEditHistory(initial));
    await act(() => {
      result.current.apply((ns) => ns.filter((n) => n.id !== 1), 'ลบโน้ตแล้ว');
    });
    expect(result.current.notes).toHaveLength(1);
    expect(result.current.notes[0].legatoGroupId).toBeUndefined();
    expect(result.current.notes[0].legatoCluster).toBeUndefined();
    await act(() => {
      result.current.undo();
    });
    expect(grouped(result.current.notes)).toEqual([1, 2]);
  });
});

describe('tremolo and h/p are exclusive on one note', () => {
  test('turning tremolo on clears h/p, and adding h/p clears tremolo', () => {
    const tagged = note(1, 0, { tag: 'h', tagUnsure: true, tagBy: 'ai' });
    const trem = toggleTremolo(tagged).note;
    expect(trem.tremolo).toBe(true);
    expect(trem.tag).toBeNull();
    expect(trem.tagUnsure).toBe(false);

    const rated = setTremoloRate(tagged, 16).note;
    expect(rated.tag).toBeNull();

    const back = toggleTag(trem, 'p').note;
    expect(back.tag).toBe('p');
    expect(back.tremolo).toBe(false);
    expect(back.tremoloRateHz).toBeUndefined();
  });

  test('adding h/p to a tremolo note clears tremolo; removing h/p does not add tremolo fields', () => {
    const n = note(1, 0, { tag: null, tremolo: true, tremoloRateHz: 10 });
    expect(toggleTag(n, 'h').note.tremolo).toBe(false);
    const plain = note(1, 0, { tag: 'h' });
    expect(toggleTag(plain, 'h').note.tremolo).toBeUndefined();
  });
});

function makeResult(events: PitchContourEvent[], bpm = 120): TranscriptionResult {
  return { events, instrument: 'phin', estimated_bpm: bpm, detected_root_midi: 60, timings_ms: {} };
}
const ev = (start: number, end: number, midi: number, over: Partial<PitchContourEvent> = {}): PitchContourEvent => ({
  start_ms: start, end_ms: end, midi_pitch: midi, confidence: 0.95, legato_marker: null, ...over,
});

describe('convertResult legato clusters and tremolo rate', () => {
  test('a 5-note legato group is not marked as a compact cluster', () => {
    const events = [0, 1, 2, 3, 4].map((k) => ev(k * 60, k * 60 + 60, 64 + k, {
      legato_marker: k ? 'h' : null, legato_group_id: 1, legato_cluster: true,
    }));
    const { notes } = convertResult(makeResult(events), 'phin', 'yai');
    expect(notes.every((n) => n.legatoGroupId === 1)).toBe(true);
    expect(notes.some((n) => n.legatoCluster)).toBe(false);
  });

  test('a cluster member split off by another voice loses the cluster flag; packed notes stay in beat order', () => {
    const events = [
      ev(0, 100, 64, { legato_group_id: 2, legato_cluster: true }),
      ev(120, 400, 52, { part: 1 }),
      ev(130, 200, 66, { legato_marker: 'h', legato_group_id: 2, legato_cluster: true }),
      ev(200, 260, 67, { legato_marker: 'h', legato_group_id: 2, legato_cluster: true }),
    ];
    const { notes } = convertResult(makeResult(events), 'phin', 'yai');
    const first = notes.find((n) => n.midi === 64)!;
    expect(first.legatoCluster).toBeUndefined();
    expect(notes.filter((n) => n.legatoCluster).map((n) => n.midi)).toEqual([66, 67]);
    for (let i = 1; i < notes.length; i++) expect(notes[i].beat).toBeGreaterThanOrEqual(notes[i - 1].beat);
  });

  test('tremolo rate falls back to strokes / duration when the rate is missing', () => {
    expect(tremoloRateOf(ev(0, 500, 64, { tremolo: true, tremolo_strokes: 8 }))).toBe(16);
    expect(tremoloRateOf(ev(0, 500, 64, { tremolo: true, tremolo_rate_hz: 9, tremolo_strokes: 8 }))).toBe(9);
    expect(tremoloRateOf(ev(0, 500, 64, { tremolo: true }))).toBeUndefined();
    const { notes } = convertResult(makeResult([ev(0, 500, 64, { tremolo: true, tremolo_strokes: 5 })]), 'phin', 'yai');
    expect(notes[0].tremoloRateHz).toBe(10);
  });
});

describe('tremoloInto stays inside the note', () => {
  test('no sound after the note end, even when the last stroke is cut short', () => {
    const sr = 22050;
    const buf = new Float32Array(sr);
    const startSec = 0.1;
    const durSec = 0.33; // 12 Hz: last stroke starts at 0.25 s and is cut at 0.33 s
    tremoloInto(buf, sr, startSec, durSec, 440, 12, 0.3);
    const endIdx = Math.ceil((startSec + durSec) * sr) + 1;
    let after = 0;
    for (let i = endIdx; i < buf.length; i++) after = Math.max(after, Math.abs(buf[i]));
    expect(after).toBe(0);
    let before = 0;
    for (let i = 0; i < endIdx; i++) before = Math.max(before, Math.abs(buf[i]));
    expect(before).toBeGreaterThan(0.05);
  });

  test('stroke count is capped for very long notes', () => {
    expect(MAX_TREMOLO_STROKES).toBe(400);
    const sr = 4000;
    const buf = new Float32Array(sr * 40);
    tremoloInto(buf, sr, 0, 39, 440, 20, 0.3); // 780 strokes requested, 400 rendered (20 s)
    let tail = 0;
    for (let i = Math.round(20.2 * sr); i < buf.length; i++) tail = Math.max(tail, Math.abs(buf[i]));
    expect(tail).toBe(0);
  });
});
