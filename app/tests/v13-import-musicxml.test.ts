import { exportSheetToMusicXml } from '@/lib/v13/export-musicxml';
import { importMusicXml } from '@/lib/v13/import-musicxml';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import type { CompositionItem } from '@/types/v13';

test('round-trips pitch, order, rest, string and fret through a measure-spanning tie', () => {
  const sheet = compositionItemsToSheet([
    { id: '1', type: 'note', midi: 66, dur: 1, stringIdx: 0, fret: 2 },
    { id: '2', type: 'rest', dur: 0.5 },
    { id: '3', type: 'note', midi: 59, dur: 5, stringIdx: 1, fret: 0 },
    { id: '4', type: 'note', midi: 62, dur: 0.25, stringIdx: 1, fret: 3 },
  ], { bpm: 120, instrument: 'guitar' });
  const xml = exportSheetToMusicXml(sheet, { title: 'A & B <demo>', composer: 'Ä' });
  expect(importMusicXml(xml)).toMatchObject({
    title: 'A & B <demo>',
    composer: 'Ä',
    instrument: 'guitar',
    strings: 6,
    bpm: 120,
    compositionItems: [
      { type: 'note', midi: 66, dur: 1, stringIdx: 0, fret: 2 },
      { type: 'rest', dur: 0.5 },
      { type: 'note', midi: 59, dur: 5, stringIdx: 1, fret: 0 },
      { type: 'note', midi: 62, dur: 0.25, stringIdx: 1, fret: 3 },
    ],
  });
});

test('chords and notes over each other come back at the same times', () => {
  const items: CompositionItem[] = [
    { id: 'am', type: 'chord', chord: 'Am', dur: 2 },
    { id: 'bb', type: 'chord', chord: 'Bb', dur: 2 },
    { id: 'bass', type: 'note', midi: 40, dur: 4, startMs: 0 },
    { id: 'top', type: 'note', midi: 64, dur: 1, startMs: 500 },
    { id: 'twin', type: 'note', midi: 67, dur: 1, startMs: 500 },
    { id: 'c', type: 'chord', chord: 'Cmaj7', dur: 1 },
    { id: 'last', type: 'note', midi: 60, dur: 1, startMs: 2000 },
    { id: 'g', type: 'chord', chord: 'G', dur: 3 },
  ];
  const sheet = (list: CompositionItem[]) => compositionItemsToSheet(list, { bpm: 120, instrument: 'guitar' });
  const heard = ({ notes, chords }: ReturnType<typeof sheet>) => ({
    notes: notes.map(({ midi, start_ms, end_ms }) => [midi, start_ms, end_ms]), chords: chords.map(({ chord, startMs, dur }) => [chord, startMs, dur]),
  });
  const before = heard(sheet(items));
  expect(before.chords).toEqual([['Am', 0, 2], ['Bb', 1000, 2], ['Cmaj7', 2000, 1], ['G', 2500, 3]]);
  const xml = exportSheetToMusicXml(sheet(items));
  expect(xml.match(/<measure /g)).toHaveLength(2);
  expect(xml).toContain('<harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind text="">major</kind></harmony>');
  expect(heard(sheet(importMusicXml(xml).compositionItems!))).toEqual(before);
});

test('chord names in the middle of one long note keep their beats', () => {
  const items = ['Am', 'C', 'Dm', 'G'].map((chord, i) => ({ id: `c${i}`, type: 'chord', chord, dur: 1 }) as CompositionItem);
  const sheet = compositionItemsToSheet([...items, { id: 'n', type: 'note', midi: 64, dur: 4 }], { bpm: 120 });
  const back = importMusicXml(exportSheetToMusicXml(sheet)).compositionItems!;
  expect(back.map((item) => (item.type === 'chord' ? item.chord : item.type))).toEqual(['Am', 'C', 'Dm', 'G', 'note']);
  expect(compositionItemsToSheet(back, { bpm: 120 }).chords.map(({ startMs }) => startMs)).toEqual([0, 500, 1000, 1500]);
});

test.each([
  '<score-partwise><part></score-partwise>',
  '<!DOCTYPE score-partwise [<!ENTITY local SYSTEM "file:///secret">]><score-partwise/>',
  '<score-partwise><part><measure><note><duration>4</duration></note></measure></part></score-partwise>',
])('rejects malformed or unsupported MusicXML: %s', (xml) => {
  expect(() => importMusicXml(xml)).toThrow();
});

test('preserves key, lyrics, Drop D and technique destinations without inventing a composer', () => {
  const sheet = compositionItemsToSheet([
    { id: 'a', type: 'note', midi: 67, dur: 1, accent: true },
    { id: 'b', type: 'note', midi: 69, dur: 1, tag: 'h' },
    { id: 'c', type: 'note', midi: 67, dur: 1, tag: 'p', slide: true },
    { id: 'd', type: 'note', midi: 71, dur: 1, tag: '~' },
  ], { bpm: 120, instrument: 'guitar', tuning: 'drop_d' });
  const xml = exportSheetToMusicXml(sheet, { stringsCount: 6, musicalKey: 'G_major', lyrics: 'A & B\n<C>' });
  expect(xml).toContain('<fifths>1</fifths>');
  expect(importMusicXml(xml)).toMatchObject({
    composer: '', musicalKey: 'G_major', lyrics: 'A & B\n<C>', tuning: 'drop_d',
    compositionItems: [{ accent: true }, { tag: 'h' }, { tag: 'p', slide: true }, { tag: '~' }],
  });
});


test('a final open slide survives our MusicXML export and import', () => {
  const sheet = compositionItemsToSheet([
    { id: 'a', type: 'note', midi: 67, dur: 1 },
    { id: 'b', type: 'note', midi: 69, dur: 1, slide: true },
  ], { bpm: 120, instrument: 'guitar', tuning: 'standard' });
  const xml = exportSheetToMusicXml(sheet, { stringsCount: 6 });
  expect(xml).not.toContain('<slide type="start"');
  expect(importMusicXml(xml).compositionItems).toMatchObject([{ midi: 67 }, { midi: 69, slide: true }]);
});
