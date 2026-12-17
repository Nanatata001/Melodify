/// <reference types="jest" />
import type { PitchContourEvent, TranscriptionResult } from '@/lib/api';
import { MAX_TREMOLO_STROKES, tremoloInto } from '@/lib/demo-audio';
import { convertResult, tremoloRateOf } from '@/lib/server-result';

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
