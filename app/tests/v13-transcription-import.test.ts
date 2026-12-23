import { selectedRangeWav } from '@/lib/segment';
import { importTranscribedSection, transcriptionProjectFields } from '@/lib/v13/transcription-import';
import { persistV13Media, saveV13LegacyMigration } from '@/lib/v13/storage';
import type { Section } from '@/state/store';
import { getActiveV13Project, getV13State, patchV13Transport, resetV13Store } from '@/state/v13-store';

jest.mock('@/lib/segment', () => ({ selectedRangeWav: jest.fn().mockResolvedValue(null) }));
jest.mock('@/lib/v13/storage', () => ({
  loadV13Workspace: jest.fn(),
  persistV13Media: jest.fn().mockResolvedValue('file:///v13/recording.wav'),
  saveV13LegacyMigration: jest.fn().mockResolvedValue(undefined),
}));

afterEach(() => jest.restoreAllMocks());

test.each([
  ['guitar', 'drop_d', 6, false],
  ['phin', 'noi', 3, false],
  ['phin', 'noi', 3, true],
] as const)('imports %s in %s tuning (%i strings, cut audio: %s) and retries a failed save', async (instrument, tuning, strings, cutAudio) => {
  resetV13Store();
  const previous = getActiveV13Project();
  const notes: Section['notes'] = [
    { id: 1, midi: 64, s: 1, beat: 0.5, dur: 1, tag: 'h', tagUnsure: false, unsure: false, startMs: 270, endMs: 780, tremolo: true },
  ];
  const section: Section = {
    id: 'section', projectId: 'legacy', name: 'Recording', state: 'ok',
    notes, origNotes: notes, bpm: 120, bars: 1, tuningKey: `${instrument}:${tuning}`,
    a: 2, b: 4, audioStart: 2, audioUri: 'file:///recording.wav', stored: false, serverJobId: 10,
    practice: { speed: 1, loop: { on: false, a: 0, b: 0 } },
    pinned: { tuning: 'drop_d', lai: 'yai', separation: 'off', fileName: 'recording.wav' },
  };
  const signal = new AbortController().signal;
  patchV13Transport({ audioSource: 'synth' }); // as left by the home demo
  jest.mocked(persistV13Media).mockClear();
  jest.mocked(saveV13LegacyMigration).mockRejectedValueOnce(new Error('disk full'));
  if (cutAudio) {
    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:section');
    jest.mocked(selectedRangeWav).mockResolvedValueOnce({ blob: new Blob(), duration: 2 });
  }

  await expect(importTranscribedSection(section, instrument, signal)).rejects.toThrow('disk full');
  await importTranscribedSection(section, instrument, signal);

  expect(getV13State().projects).toEqual([getActiveV13Project(), previous]);
  expect(getActiveV13Project()).toMatchObject({
    title: 'Recording', instrument, tuning, strings, bpm: 120, lastJobId: 10,
    sourceAudioUri: 'file:///v13/recording.wav',
    layers: [{ clips: [{ startSec: 0, duration: 2, trimStart: cutAudio ? 0 : 2, uri: 'file:///v13/recording.wav' }] }],
    compositionItems: [{ type: 'note', midi: 64, dur: 1, tag: 'h', tremolo: true, startMs: 270, endMs: 780 }],
  });
  expect(getV13State().transport.audioSource).toBe('original');
  expect(persistV13Media).toHaveBeenCalledTimes(1);
  expect(persistV13Media).toHaveBeenCalledWith(
    expect.any(String), cutAudio ? expect.stringMatching(/^blob:/) : section.audioUri, cutAudio ? 'section.wav' : 'audio.wav',
  );
  expect(saveV13LegacyMigration).toHaveBeenLastCalledWith([section.id]);
});

test('a video clip keeps its picture, offset to the picked range, for practice', async () => {
  resetV13Store();
  const section: Section = {
    id: 'vid', projectId: 'legacy', name: 'Lai', state: 'ok', notes: [], origNotes: [], bpm: 120, bars: 1,
    tuningKey: 'phin:noi', a: 5, b: 9, audioStart: 5, audioUri: 'file:///lai.mp4', stored: false,
    practice: { speed: 1, loop: { on: false, a: 0, b: 0 } },
    pinned: { tuning: 'noi', lai: 'noi', separation: 'off', fileName: 'lai.mp4' },
  };
  await importTranscribedSection(section, 'phin', new AbortController().signal);
  expect(getActiveV13Project()?.refVideo).toMatchObject({ type: 'local', title: 'lai.mp4', startSec: 5, uri: 'file:///v13/recording.wav' });
  expect(persistV13Media).toHaveBeenCalledWith(expect.stringMatching(/-video$/), 'file:///lai.mp4', 'lai.mp4');
});

test('legacy migration keeps a chosen string and fret, and drops one that no longer sounds the note', () => {
  const notes: Section['notes'] = [
    { id: 1, midi: 64, s: 2, beat: 0, dur: 1, tag: null, tagUnsure: false, unsure: false },
    { id: 2, midi: 40, s: 1, beat: 1, dur: 1, tag: null, tagUnsure: false, unsure: false },
  ];
  const section = {
    id: 's', projectId: 'p', name: 'x', state: 'ok', notes, origNotes: notes, bpm: 120, bars: 1, tuningKey: 'guitar:standard',
    a: 0, b: 2, stored: false, practice: { speed: 1, loop: { on: false, a: 0, b: 0 } }, pinned: { tuning: 'standard', lai: 'auto', separation: 'off' },
  } as unknown as Section;
  const [first, second] = transcriptionProjectFields(section, 'guitar', false).compositionItems;
  expect(first).toMatchObject({ stringIdx: 1, fret: 5 });
  expect(second).not.toHaveProperty('fret');
});
