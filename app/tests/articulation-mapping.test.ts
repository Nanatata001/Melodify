/// <reference types="jest" />
import { act, renderHook } from '@testing-library/react-native';

import type { PitchContourEvent, TranscriptionResult } from '../src/lib/api';
import { useEditHistory } from '../src/lib/edit';
import { needsCheck, setScoreContext, type Note } from '../src/lib/music';
import { mergeCloudProject, snapshotProject, type ProjectWorkspace } from '../src/lib/project-snapshot';
import { convertResult, LEGATO_UNSURE, TREMOLO_UNSURE } from '../src/lib/server-result';
import { assignStrings } from '../src/lib/strings';
import { beatToMs, buildTimeMap, msToBeat } from '../src/lib/time-map';
import type { Project, Section } from '../src/state/store';

function makeResult(events: PitchContourEvent[], bpm = 120): TranscriptionResult {
  return {
    events,
    instrument: 'phin',
    estimated_bpm: bpm,
    detected_root_midi: 60,
    timings_ms: {},
  };
}

describe('articulation thresholds and mapping (server-result.ts & music.ts)', () => {
  test('uses 0.70 threshold for both LEGATO_UNSURE and TREMOLO_UNSURE', () => {
    expect(LEGATO_UNSURE).toBe(0.70);
    expect(TREMOLO_UNSURE).toBe(0.70);

    const res = makeResult([
      { start_ms: 0, end_ms: 400, midi_pitch: 64, confidence: 0.95, legato_marker: null },
      {
        start_ms: 500, end_ms: 900, midi_pitch: 67, confidence: 0.95,
        legato_marker: 'h', legato_confidence: 0.69, legato_source: 'ai',
      },
      {
        start_ms: 1000, end_ms: 1400, midi_pitch: 69, confidence: 0.95,
        legato_marker: 'p', legato_confidence: 0.70, legato_source: 'ai',
      },
      {
        start_ms: 1500, end_ms: 1900, midi_pitch: 64, confidence: 0.95,
        legato_marker: null, tremolo: true, tremolo_confidence: 0.69, tremolo_source: 'ai', tremolo_rate_hz: 11.2,
      },
      {
        start_ms: 2000, end_ms: 2400, midi_pitch: 67, confidence: 0.95,
        legato_marker: null, tremolo: true, tremolo_confidence: 0.70, tremolo_source: 'ai', tremolo_rate_hz: 12.5,
      },
      {
        start_ms: 2500, end_ms: 2900, midi_pitch: 69, confidence: 0.95,
        legato_marker: null, tremolo: true, tremolo_confidence: 0.4, tremolo_source: 'user',
      },
      {
        start_ms: 3000, end_ms: 3400, midi_pitch: 64, confidence: 0.95,
        legato_marker: null, tremolo: true,
      },
    ]);

    const { notes } = convertResult(res, 'phin', 'yai');

    // Legato 0.69 -> unsure, 0.70 -> confident
    expect(notes[1].tag).toBe('h');
    expect(notes[1].tagUnsure).toBe(true);
    expect(notes[1].tagBy).toBe('ai');
    expect(notes[2].tag).toBe('p');
    expect(notes[2].tagUnsure).toBe(false);

    // Tremolo 0.69 -> unsure, 0.70 -> confident, user -> confident, missing conf -> confident
    expect(notes[3]).toMatchObject({ tremolo: true, tremoloUnsure: true, tremoloBy: 'ai', tremoloRateHz: 11.2 });
    expect(notes[4]).toMatchObject({ tremolo: true, tremoloBy: 'ai', tremoloRateHz: 12.5 });
    expect(notes[4].tremoloUnsure).toBeUndefined();
    expect(notes[5]).toMatchObject({ tremolo: true, tremoloBy: 'user' });
    expect(notes[5].tremoloUnsure).toBeUndefined();
    expect(notes[6]).toMatchObject({ tremolo: true, tremoloBy: 'ai' });
    expect(notes[6].tremoloUnsure).toBeUndefined();

    // needsCheck reflects unsure tremolo
    expect(needsCheck(notes[3])).toBe(true);
    expect(needsCheck(notes[4])).toBe(false);
    expect(needsCheck({ ...notes[4], tremolo: false, tremoloUnsure: true })).toBe(false);
  });
});

describe('legatoCluster anchor quantization and buildTimeMap monotonicity', () => {
  test('anchors a 3-note legato cluster in 1 quarter-beat slot and preserves held landing note', () => {
    // 120 bpm -> 1 beat = 500ms, 1 quarter-beat = 125ms.
    // Cluster starts at 500ms (beat 1.0) and landing note holds until 1000ms (beat 2.0).
    const res = makeResult([
      { start_ms: 0, end_ms: 450, midi_pitch: 64, confidence: 0.95, legato_marker: null },
      {
        start_ms: 500, end_ms: 535, midi_pitch: 64, confidence: 0.95,
        legato_marker: null, legato_group_id: 7, legato_cluster: true,
      },
      {
        start_ms: 535, end_ms: 570, midi_pitch: 67, confidence: 0.95,
        legato_marker: 'h', legato_confidence: 0.9, legato_group_id: 7, legato_cluster: true,
      },
      {
        start_ms: 570, end_ms: 1000, midi_pitch: 64, confidence: 0.95,
        legato_marker: 'p', legato_confidence: 0.9, legato_group_id: 7, legato_cluster: true,
      },
    ], 120);

    const { notes, bpm, bars } = convertResult(res, 'phin', 'yai');
    const [n0, n1, n2] = notes.slice(1, 4);
    const step = 0.25 / 3;

    expect(n0.beat).toBeCloseTo(1.0, 6);
    expect(n1.beat).toBeCloseTo(1.0 + step, 6);
    expect(n2.beat).toBeCloseTo(1.0 + 2 * step, 6);
    expect(n2.beat).toBeLessThan(1.25);

    expect(n0.dur).toBeCloseTo(step, 6);
    expect(n1.dur).toBeCloseTo(step, 6);
    // Landing note ends at beat 2.0 (q(1000) = 2.0)
    expect(n2.beat + n2.dur).toBeCloseTo(2.0, 6);
    expect(n2.dur).toBeGreaterThan(step);

    // Same string across the rapid legato chain
    expect(n0.s).toBe(n1.s);
    expect(n1.s).toBe(n2.s);

    // Strictly monotonic time-map with zero drift on cluster anchors
    const tm = buildTimeMap(notes, bpm, bars * 4);
    for (let k = 1; k < tm.beats.length; k++) {
      expect(tm.beats[k]).toBeGreaterThan(tm.beats[k - 1]);
      expect(tm.ms[k]).toBeGreaterThan(tm.ms[k - 1]);
    }
    expect(beatToMs(tm, n0.beat)).toBeCloseTo(500, 3);
    expect(beatToMs(tm, n1.beat)).toBeCloseTo(535, 3);
    expect(beatToMs(tm, n2.beat)).toBeCloseTo(570, 3);
    expect(msToBeat(tm, 535)).toBeCloseTo(n1.beat, 5);
  });

  test('anchors a 4-note legato cluster and keeps degenerate timestamps strictly monotonic', () => {
    const res = makeResult([
      {
        start_ms: 1000, end_ms: 1040, midi_pitch: 64, confidence: 0.95,
        legato_marker: null, legato_group_id: 3, legato_cluster: true,
      },
      {
        // Same start_ms as previous note to verify monotonic clamping
        start_ms: 1000, end_ms: 1040, midi_pitch: 67, confidence: 0.95,
        legato_marker: 'h', legato_confidence: 0.9, legato_group_id: 3, legato_cluster: true,
      },
      {
        start_ms: 1030, end_ms: 1070, midi_pitch: 69, confidence: 0.95,
        legato_marker: 'h', legato_confidence: 0.9, legato_group_id: 3, legato_cluster: true,
      },
      {
        start_ms: 1060, end_ms: 1090, midi_pitch: 67, confidence: 0.95,
        legato_marker: 'p', legato_confidence: 0.9, legato_group_id: 3, legato_cluster: true,
      },
    ], 120);

    const { notes, bpm, bars } = convertResult(res, 'phin', 'yai');
    const step = 0.25 / 4;

    expect(notes).toHaveLength(4);
    notes.forEach((n, k) => {
      expect(n.beat).toBeCloseTo(2.0 + k * step, 6);
      expect(n.dur).toBeCloseTo(step, 6);
      if (k > 0) {
        expect(n.startMs!).toBeGreaterThan(notes[k - 1].startMs!);
        expect(n.endMs!).toBeGreaterThan(notes[k - 1].endMs!);
      }
    });
    expect(notes[3].beat + notes[3].dur).toBeCloseTo(2.25, 6);

    const tm = buildTimeMap(notes, bpm, bars * 4);
    for (let k = 1; k < tm.beats.length; k++) {
      expect(tm.beats[k]).toBeGreaterThan(tm.beats[k - 1]);
      expect(tm.ms[k]).toBeGreaterThan(tm.ms[k - 1]);
    }
    // All 4 cluster notes are present as anchors in tm.beats
    for (const n of notes) {
      expect(beatToMs(tm, n.beat)).toBeCloseTo(n.startMs!, 3);
    }
  });
});

describe('strings.ts legato chord-grouping guard & edit.ts startMs tie-break', () => {
  test('never stacks rapid h/p or shared legatoGroupId chains as simultaneous chords on guitar or phin', () => {
    setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:standard' });
    const guitarStrings = assignStrings([
      { midi: 64, tag: null, startMs: 500, legatoGroupId: 4 },
      { midi: 67, tag: 'h', startMs: 520, legatoGroupId: 4 },
      { midi: 69, tag: 'h', startMs: 540, legatoGroupId: 4 },
    ]);
    expect(guitarStrings[0]).toBe(guitarStrings[1]);
    expect(guitarStrings[1]).toBe(guitarStrings[2]);

    setScoreContext({ instrument: 'phin', tuningKey: 'phin:yai' });
    const phinStrings = assignStrings([
      { midi: 64, tag: null, startMs: 500, legatoGroupId: 5 },
      { midi: 67, tag: 'h', startMs: 520, legatoGroupId: 5 },
      { midi: 64, tag: 'p', startMs: 540, legatoGroupId: 5 },
    ]);
    expect(phinStrings[0]).toBe(phinStrings[1]);
    expect(phinStrings[1]).toBe(phinStrings[2]);
  });

  test('useEditHistory breaks beat ties using startMs so sub-beat clusters stay ordered', async () => {
    const base: Note[] = [
      { id: 10, midi: 64, beat: 1, dur: 0.125, tag: null, tagUnsure: false, unsure: false, s: 1, startMs: 500, endMs: 530 },
      { id: 11, midi: 67, beat: 1, dur: 0.125, tag: 'h', tagUnsure: false, unsure: false, s: 1, startMs: 530, endMs: 560 },
    ];
    const { result } = await renderHook(() => useEditHistory(base));
    await act(() => {
      // Reverse array order on commit; sort must restore temporal order via startMs tie-break
      result.current.apply((ns) => [ns[1], ns[0]], 'เรียงใหม่');
    });
    expect(result.current.notes.map((n) => n.id)).toEqual([10, 11]);
  });
});

describe('project-snapshot.ts articulation fields round-trip & backward compatibility', () => {
  function makeWorkspace(notes: Note[]): ProjectWorkspace {
    const project: Project = {
      id: 'p-art', name: 'ลายลำเพลิน', instrument: 'phin', songLen: 10, sectionIds: ['s-art'],
      updatedAt: 99, cover: ['#111', '#222'], share: { vis: 'private', token: null, revokedTokens: [] },
    };
    const section: Section = {
      id: 's-art', projectId: 'p-art', name: 'ท่อน 1', a: 0, b: 10, state: 'ok', stored: false,
      bpm: 120, bars: 2, notes, origNotes: notes,
      practice: { speed: 1, loop: { on: false, a: 0, b: 4 } },
      audioUri: null, audioKey: null, audioStart: 0,
    };
    return { projects: { 'p-art': project }, sections: { 's-art': section } };
  }

  test('preserves all 6 new articulation fields across snapshot and mergeCloudProject', () => {
    const richNote: Note = {
      id: 1, midi: 64, beat: 1, dur: 0.25, tag: 'h', tagUnsure: false, unsure: false, s: 1,
      startMs: 500, endMs: 625, tremolo: true, tremoloUnsure: true, tremoloBy: 'ai',
      tremoloRateHz: 11.8, legatoGroupId: 9, legatoCluster: true,
    };
    const ws = makeWorkspace([richNote]);
    const snap = snapshotProject(ws.projects['p-art'], ws.sections);
    const merged = mergeCloudProject({ projects: {}, sections: {} }, { ok: true, snapshot: snap });

    expect(merged.status).toBe('imported');
    expect(merged.workspace.sections['s-art'].notes[0]).toMatchObject({
      tremolo: true,
      tremoloUnsure: true,
      tremoloBy: 'ai',
      tremoloRateHz: 11.8,
      legatoGroupId: 9,
      legatoCluster: true,
    });
  });

  test('loads legacy snapshots without the 6 new fields cleanly and rejects malformed articulation fields', () => {
    const legacyNote: Note = {
      id: 2, midi: 60, beat: 0, dur: 1, tag: null, tagUnsure: false, unsure: false, s: 2,
      startMs: 0, endMs: 500,
    };
    const ws = makeWorkspace([legacyNote]);
    const snap = JSON.parse(JSON.stringify(snapshotProject(ws.projects['p-art'], ws.sections)));
    const merged = mergeCloudProject({ projects: {}, sections: {} }, { ok: true, snapshot: snap });
    expect(merged.status).toBe('imported');
    expect(merged.workspace.sections['s-art'].notes[0].tremolo).toBeUndefined();
    expect(merged.workspace.sections['s-art'].notes[0].legatoGroupId).toBeUndefined();

    const corrupt = {
      ...snap,
      sections: [{
        ...snap.sections[0],
        notes: [{ ...snap.sections[0].notes[0], tremoloBy: 'invalid-source' }],
      }],
    };
    expect(mergeCloudProject({ projects: {}, sections: {} }, { ok: true, snapshot: corrupt }).status).toBe('failed');
  });
});
