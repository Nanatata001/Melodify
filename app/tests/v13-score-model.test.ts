import { deleteScoreItem } from '@/components/v13/score/editor-items';
import { buildScoreItems, buildTextTab, createScoreDemo, scaleFor, scoreSections, scoreShortcut, scoreView, thaiPitch } from '@/components/v13/score/score-model';
import { compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import type { CompositionItem, StudioProject } from '@/types/v13';

test('deleting by id removes only that raw entry and records its original index', () => {
  const items: CompositionItem[] = [
    { id: 'chord', type: 'chord', chord: 'Am', dur: 1 },
    { id: 'late', type: 'note', midi: 64, dur: 1, startMs: 1000 },
    { id: 'early', type: 'note', midi: 69, dur: 1, startMs: 0 },
  ];
  const project = { compositionItems: items } as StudioProject;
  const edited = deleteScoreItem(project, 'late');
  expect(edited.compositionItems).toEqual([items[0], items[2]]);
  expect(edited.editOps).toEqual([{ op: 'delete', index: 1 }]);
  expect(project.compositionItems).toHaveLength(3);
  expect(deleteScoreItem(edited, 'late')).toBe(edited);
});

test('the screen shows one notation at a time; paper and "all" show every format', () => {
  expect(scoreView('all', true)).toBe('tab');
  expect(scoreView('all', false)).toBe('staff');
  expect(scoreView('thai', true)).toBe('thai');
  expect(scoreSections('staff', false, false, true)).toEqual(['staff', 'stamps', 'lyrics']);
  expect(scoreSections('tab', false, false, false)).toEqual(['engraving', 'lyrics']);
  expect(scoreSections('thai', false, false, true)).toEqual(['stamps', 'thai-table', 'lyrics']);
  const allFormats = ['staff', 'thai-bars', 'stamps', 'text-tab', 'engraving', 'thai-table', 'lyrics'];
  expect(scoreSections('staff', true, false, false)).toEqual(allFormats);
  expect(scoreSections('thai', false, true, false)).toEqual(allFormats);
});

test('score entries keep their ids when the bridge sorts timed notes around chords and rests', () => {
  const items: CompositionItem[] = [
    { id: 'late', type: 'note', midi: 64, dur: 1, startMs: 1000, endMs: 1500 },
    { id: 'chord', type: 'chord', chord: 'Am', dur: 1 },
    { id: 'rest', type: 'rest', dur: 0.5 },
    { id: 'early', type: 'note', midi: 69, dur: 1, startMs: 0, endMs: 500 },
    { id: 'legacy', type: 'note', midi: 72, dur: 1 },
  ];
  const entries = buildScoreItems(items, compositionItemsToSheet(items, { bpm: 120 }));

  expect(entries.map(({ item, note, startMs }) => [item.id, note?.index ?? null, startMs])).toEqual([
    ['late', 1, 1000], ['chord', null, 1500], ['rest', null, 1500], ['early', 0, 0], ['legacy', 2, 1750],
  ]);
  // The staff (entries) and the TAB (sheet notes) put every note at the same time.
  for (const { note, startMs } of entries) if (note) expect(startMs).toBe(note.start_ms);
});

test('six-string text TAB uses the locked string and keeps the rest column', () => {
  const items: CompositionItem[] = [
    { id: 'rest', type: 'rest', dur: 1 },
    { id: 'low-e', type: 'note', midi: 40, dur: 1, stringIdx: 5, fret: 0, fingerLocked: true },
  ];
  const sheet = compositionItemsToSheet(items, { instrument: 'guitar', tuning: 'standard', bpm: 120 });
  const [block] = buildTextTab(buildScoreItems(items, sheet), Object.values(resolveTuning('guitar').open), 120);
  expect(block.split('\n')).toHaveLength(6);
  expect(block.split('\n')[5]).toBe('S6 (E2 ) |---0--');
});

test('text TAB draws a bar line where the bar ends, not after every four notes', () => {
  const items: CompositionItem[] = [...Array(8).fill(0.5), 1].map((dur, i) => ({ id: `n${i}`, type: 'note', midi: 64, dur }));
  const sheet = compositionItemsToSheet(items, { bpm: 112 });
  const [block] = buildTextTab(buildScoreItems(items, sheet), Object.values(resolveTuning('phin').open), 112);
  expect(block.split('\n')[0]).toBe('S1 (E4 ) |0--0--0--0--0--0--0--0--|0--');
});

test('physical keyboard codes distinguish the piano from overlapping shifted chord shortcuts', () => {
  expect(scoreShortcut('KeyW', false, 60)).toEqual({ midi: 61 });
  expect(scoreShortcut('KeyW', true, 60)).toEqual({ chord: 'C' });
  expect(scoreShortcut('Digit0', false, 60)).toEqual({ midi: 74 });
  expect(scoreShortcut('Semicolon', false, 60)).toEqual({ midi: 76 });
  expect(scoreShortcut('ArrowLeft', false, 60)).toBeUndefined();
});

test('names and digit keys follow the key of the song, like the notes on the sheet', () => {
  const items: CompositionItem[] = [{ id: 'a', type: 'note', midi: 66, dur: 1 }];
  const { doMidi, notes } = compositionItemsToSheet(items, { bpm: 120, musicalKey: 'D_major' });
  expect(thaiPitch(66, doMidi)).toBe(notes[0].thai);
  expect(notes[0].thai).toBe('ม');
  expect(scoreShortcut('Digit2', false, doMidi)).toEqual({ midi: 62 });
  expect(scoreShortcut('KeyA', false, doMidi)).toEqual({ midi: 60 }); // the piano keys stay on their pitch
});

test('a phin scale lock does not follow the user into a guitar song', () => {
  expect(scaleFor(undefined, false)).toBe('am_phin');
  expect(scaleFor('gm_phin', false)).toBe('gm_phin');
  expect(scaleFor('gm_phin', true)).toBe('free');
  expect(scaleFor('c_major', true)).toBe('c_major');
});

test('the demo supplies the reference chords and phrase without saved fret assumptions', () => {
  let index = 0;
  const items = createScoreDemo(() => String(index++));
  expect(items.filter((item) => item.type === 'chord').map(({ chord }) => chord)).toEqual(['Am', 'G', 'Em']);
  expect(items.filter((item) => item.type === 'note')).toHaveLength(11);
  expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
});
