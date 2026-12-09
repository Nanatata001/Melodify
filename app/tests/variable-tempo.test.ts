import { convertResult } from '../src/lib/server-result';
import type { TranscriptionResult } from '../src/lib/api';

test('beat anchors place accelerating notes on successive beats while preserving real playback times', () => {
  const times = [0, 600, 1200, 1600, 2000];
  const result: TranscriptionResult = {
    instrument: 'phin', estimated_bpm: 120, beat_times_ms: times,
    detected_root_midi: 60, timings_ms: {},
    events: times.map((start_ms, i) => ({ start_ms, end_ms: start_ms + 200, midi_pitch: 60 + i, confidence: 1, legato_marker: null })),
  };
  const notes = convertResult(result, 'phin', 'yai').notes;
  expect(notes.map(n => n.beat)).toEqual([0, 1, 2, 3, 4]);
  expect(notes.map(n => n.startMs)).toEqual(times);
});

test('notes before the first detected anchor remain distinct', () => {
  const result: TranscriptionResult = {
    instrument: 'phin', estimated_bpm: 120, beat_times_ms: [1000, 1500, 2000, 2500],
    detected_root_midi: 60, timings_ms: {},
    events: [0, 500, 1000].map((start_ms, i) => ({ start_ms, end_ms: start_ms + 200, midi_pitch: 60 + i, confidence: 1, legato_marker: null })),
  };
  expect(convertResult(result, 'phin', 'yai').notes.map(n => n.beat)).toEqual([0, 1, 2]);
});

describe('editing on a detected beat grid', () => {
  // beats 0..4 speed up: 600 ms, 600 ms, 400 ms, 400 ms
  const grid = [0, 600, 1200, 1600, 2000];
  const { buildTimeMap, beatToMs, msToBeat } = require('../src/lib/time-map') as typeof import('../src/lib/time-map');
  const { shiftBeats, shiftMs } = require('../src/lib/note-edit') as typeof import('../src/lib/note-edit');
  const note = (id: number, beat: number, startMs: number) =>
    ({ id, beat, dur: 1, midi: 60, s: 0, startMs, endMs: startMs + 200 }) as import('../src/lib/music').Note;

  test('the time map follows the grid instead of one BPM', () => {
    const map = buildTimeMap([], 120, 8, grid);
    expect(map.usesBeatGrid).toBe(true);
    expect(beatToMs(map, 3)).toBe(1600);
    expect(msToBeat(map, 1400)).toBeCloseTo(2.5);
  });

  test('moving a note one beat in the fast part moves it by that beat length, not 60000/bpm', () => {
    const moved = shiftBeats(note(1, 2, 1200), 1, 120, 8, grid);
    expect(moved.beat).toBe(3);
    expect(moved.startMs).toBe(1600); // +400 ms on the grid; a single 120 BPM would give 1700
  });

  test('without a grid the old single-BPM behaviour is unchanged', () => {
    expect(shiftBeats(note(1, 2, 1000), 1, 120, 8).startMs).toBe(1500);
  });

  test('a fine nudge re-derives the beat from the grid', () => {
    const others = [note(2, 0, 0), note(3, 4, 2000)];
    const nudged = shiftMs(note(1, 2, 1200), 400, others, 120, 8, grid);
    expect(nudged.startMs).toBe(1600);
    expect(nudged.beat).toBe(3);
  });
});
