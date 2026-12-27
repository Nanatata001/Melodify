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

const file = (measures: string) => `<score-partwise><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1">${measures}</part></score-partwise>`;
const quarter = (step: string, octave = 4) => `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration></note>`;

test('jumps, a new key and a printed tempo are read or reported, and a pickup survives a key without an entry', () => {
  const onUnsure = jest.fn();
  const attributes = (fifths: number) => `<attributes><divisions>1</divisions><key><fifths>${fifths}</fifths><mode>major</mode></key></attributes>`;
  const direction = (type: string, sound = '') => `<direction><direction-type>${type}</direction-type>${sound}</direction>`;
  const mark = (beats: number) => direction(`<metronome><beat-unit>half</beat-unit><per-minute>${beats}</per-minute></metronome>`);
  const bar = (inner = '') => `<measure>${inner}${quarter('C')}${quarter('D')}${quarter('E')}${quarter('F')}</measure>`;
  expect(importMusicXml(file(bar(attributes(0) + mark(70)) + bar()), onUnsure).bpm).toBe(140);
  expect(onUnsure).not.toHaveBeenCalled();
  for (const odd of [mark(80), attributes(1), direction('<segno/>'), direction('<words>D.C. al Fine</words>'), direction('<words>x</words>', '<sound dacapo="yes"/>')]) {
    importMusicXml(file(bar(attributes(0) + mark(70)) + bar(odd)), onUnsure);
  }
  expect(onUnsure).toHaveBeenCalledTimes(5);
  const flat = importMusicXml(file(`<measure implicit="yes">${attributes(-6)}${quarter('G')}</measure>${bar()}`), onUnsure);
  expect(flat.compositionItems![0]).toMatchObject({ type: 'rest', dur: 3 });
  expect(onUnsure).toHaveBeenCalledTimes(6);
});

test('the instrument and a slide before a closing rest come back', () => {
  const sheet = compositionItemsToSheet([
    { id: 'a', type: 'note', midi: 67, dur: 1 }, { id: 'b', type: 'note', midi: 69, dur: 1, slide: true }, { id: 'r', type: 'rest', dur: 2 },
  ], { bpm: 100, instrument: 'khaen', tuning: 'Am' });
  const back = importMusicXml(exportSheetToMusicXml(sheet, { instrument: 'khaen', stringsCount: 3 }));
  expect(back).toMatchObject({ instrument: 'khaen', strings: 3, tuning: 'Am' });
  expect(back.compositionItems!.find((item) => item.type === 'note' && item.midi === 69)).toMatchObject({ slide: true });
});

test('a pickup bar, a transposing part and a key without an entry are read right; what cannot be shown is reported', () => {
  const onUnsure = jest.fn();
  const attributes = (inner: string) => `<attributes><divisions>1</divisions>${inner}<time><beats>4</beats><beat-type>4</beat-type></time><transpose><chromatic>0</chromatic><octave-change>-1</octave-change></transpose></attributes>`;
  const bar = `<measure>${quarter('C')}${quarter('D')}${quarter('E')}${quarter('F')}</measure>`;
  const song = importMusicXml(file(`<measure implicit="yes">${attributes('')}${quarter('G')}</measure>${bar}`), onUnsure);
  expect(song.compositionItems!.slice(0, 3)).toMatchObject([{ type: 'rest', dur: 3 }, { type: 'note', midi: 55 }, { type: 'note', midi: 48 }]);
  expect(onUnsure).not.toHaveBeenCalled();

  expect(importMusicXml(file(`<measure>${attributes('<key><fifths>1</fifths><mode>minor</mode></key>')}${quarter('E')}</measure>`), onUnsure).musicalKey).toBe('G_major');
  expect(onUnsure).toHaveBeenCalledTimes(1);
  importMusicXml(file(`<measure><attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>${quarter('E')}</measure>`), onUnsure);
  importMusicXml(file(`<measure>${quarter('E')}<barline><repeat direction="backward"/></barline></measure>`), onUnsure);
  expect(onUnsure).toHaveBeenCalledTimes(3);
});

test('tremolo survives, flat keys are spelled with flats and an arc starts on the string it is played on', () => {
  const xml = exportSheetToMusicXml(compositionItemsToSheet([
    { id: 'a', type: 'note', midi: 64, dur: 1, stringIdx: 1, fret: 5, startMs: 0, endMs: 500 },
    { id: 'b', type: 'note', midi: 69, dur: 1, stringIdx: 0, fret: 5, startMs: 0, endMs: 500 },
    { id: 'c', type: 'note', midi: 65, dur: 1, stringIdx: 1, fret: 6, tag: 'h', startMs: 500, endMs: 1000 },
    { id: 'd', type: 'note', midi: 70, dur: 1, tremolo: true, startMs: 1000, endMs: 1500 },
  ], { bpm: 120, instrument: 'guitar', tuning: 'standard' }), { stringsCount: 6, musicalKey: 'F_major' });
  expect(xml).toContain('<step>B</step><alter>-1</alter>');
  expect(xml).not.toContain('<step>A</step><alter>1</alter>');
  const starts = xml.split('<note>').filter((part) => part.includes('<hammer-on type="start"'));
  expect(starts).toHaveLength(1);
  expect(starts[0]).toContain('<step>E</step>');
  expect(importMusicXml(xml).compositionItems!.at(-1)).toMatchObject({ midi: 70, tremolo: true });
});
