/// <reference types="jest" />
import type { TranscriptionResult } from '@/lib/api';
import type { Note } from '@/lib/music';
import { toggleAccent, toggleTag } from '@/lib/note-edit';
import { mergeCloudProject, snapshotProject, type ProjectWorkspace } from '@/lib/project-snapshot';
import { convertResult } from '@/lib/server-result';
import { slidePath, tupletBracketPath, tupletCount, tupletSpans } from '@/components/score/sheet-layout';
import type { Project, Section } from '@/state/store';

const note = (id: number, over: Partial<Note> = {}): Note =>
  ({ id, midi: 60 + id, beat: id, dur: 1, tag: null, tagUnsure: false, unsure: false, s: 1, ...over });

describe('tupletCount', () => {
  test('3, 5, 6, 7 are tuplets; 1, 2, 4, 8 are not', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(tupletCount)).toEqual([null, null, 3, null, 5, 6, 7, null]);
  });
});

describe('tupletSpans / paths', () => {
  test('brackets only beats with 3/5/6/7 columns, skipping legato clusters', () => {
    const spans = tupletSpans([
      { hold: 0, weights: [1, 1, 1], plain: true },
      { hold: 0, weights: [1, 1], plain: true },
      { hold: 0, weights: [1, 1, 1], plain: false },
      { hold: 1, weights: [1, 1, 1, 1, 1], plain: true },
    ]);
    expect(spans.map((s) => [s.beat, s.count])).toEqual([[0, 3], [3, 5]]);
    expect(spans[0].x1).toBeCloseTo(0);
    expect(spans[0].x2).toBeCloseTo(3 / 14);
    expect(spans[1].x1).toBeCloseTo(9 / 14); // hold cell excluded
    expect(spans[1].x2).toBeCloseTo(1);
  });

  test('bracket has a gap for the number and vanishes when too narrow', () => {
    expect(tupletBracketPath(0, 40, 10)).toBe('M0 7 L0 10 L14 10 M26 10 L40 10 L40 7');
    expect(tupletBracketPath(0, 10, 10)).toBe('');
  });

  test('slide line rises for up and falls for down; lead-in without a previous note', () => {
    expect(slidePath(10, 60, 20, true)).toBe('M17.0 23.5 L53.0 16.5');
    expect(slidePath(10, 60, 20, false)).toBe('M17.0 16.5 L53.0 23.5');
    expect(slidePath(null, 60, 20, true)).toBe('M41.0 23.5 L53.0 16.5');
  });
});

describe('slide tag and accent plumbing', () => {
  test("server legato_marker 's' becomes tag 's'", () => {
    const res: TranscriptionResult = {
      instrument: 'phin', estimated_bpm: 72, detected_root_midi: null, timings_ms: {},
      events: [
        { start_ms: 0, end_ms: 400, midi_pitch: 64, confidence: 0.95, legato_marker: null },
        { start_ms: 500, end_ms: 900, midi_pitch: 66, confidence: 0.95, legato_marker: 's' },
      ],
    };
    const { notes } = convertResult(res, 'phin', 'yai');
    expect(notes.map((n) => n.tag)).toEqual([null, 's']);
  });

  test('toggleTag cycles s and toggleAccent sets/clears accent without a stray key', () => {
    const n = note(1);
    const slid = toggleTag(n, 's');
    expect(slid.note.tag).toBe('s');
    expect(slid.label).toBe('ใส่สไลด์');
    expect(toggleTag(slid.note, 's').note.tag).toBeNull();
    const acc = toggleAccent(n);
    expect(acc.note.accent).toBe(true);
    const off = toggleAccent(acc.note);
    expect('accent' in off.note).toBe(false);
  });

  test('tag s and accent survive snapshot save and import', () => {
    const project: Project = { id: 'p1', name: 'x', instrument: 'phin', songLen: 0, sectionIds: ['s1'], updatedAt: 1,
      cover: ['#1', '#2'], share: { vis: 'private', token: null, revokedTokens: [], publicId: null } };
    const section: Section = { id: 's1', projectId: 'p1', name: 'ท่อน', a: 0, b: 0, state: 'none', stored: true,
      bpm: 72, bars: 4, notes: [note(1, { tag: 's', accent: true }), note(2)], origNotes: [],
      practice: { speed: 1, loop: { on: false, a: 0, b: 4 } }, audioUri: null, audioKey: null, audioStart: 0 };
    const ws: ProjectWorkspace = { projects: { p1: project }, sections: { s1: section } };
    const snap = JSON.parse(JSON.stringify(snapshotProject(project, ws.sections)));
    expect(snap.sections[0].notes[0]).toMatchObject({ tag: 's', accent: true });
    const res = mergeCloudProject({ projects: {}, sections: {} }, { ok: true, snapshot: snap });
    expect(res.status).toBe('imported');
    expect(res.workspace.sections.s1.notes[0]).toMatchObject({ tag: 's', accent: true });
    expect(res.workspace.sections.s1.notes[1].accent).toBeUndefined();
  });
});
