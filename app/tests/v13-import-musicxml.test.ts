import { exportSheetToMusicXml } from '@/lib/v13/export-musicxml';
import { importMusicXml } from '@/lib/v13/import-musicxml';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';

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
