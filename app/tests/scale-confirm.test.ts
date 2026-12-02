/// <reference types="jest" />
import { assignStrings } from '../src/lib/strings';
import { fretOf, needsCheck, outOfScale, setScoreContext, type Note } from '../src/lib/music';
import { confirmOk, setGuitarPosition, setOctave, setSyllable, shiftSemitones } from '../src/lib/note-edit';

// phin ลายใหญ่: ด = C4 (60), scale ล ด ร ม ซ. ท ต่ำ = B3 (59) is outside it.
const TI_LOW = 59;
const note = (over: Partial<Note> = {}): Note => ({
  id: 1, beat: 0, dur: 1, midi: TI_LOW, tag: null, tagUnsure: false, unsure: false, s: 2, ...over,
});

beforeEach(() => setScoreContext({}));

test('an out-of-scale note is flagged until the player confirms it', () => {
  const n = note();
  expect(outOfScale(n)).toBe(true);
  expect(needsCheck(n)).toBe(true);

  const { note: ok, label } = confirmOk(n);

  expect(ok.scaleOk).toBe(true);
  expect(outOfScale(ok)).toBe(false);
  expect(needsCheck(ok)).toBe(false);
  expect(label).toBe('ยืนยันว่าโน้ตนี้ถูกแล้ว');
});

test('confirming does not change the original note', () => {
  const n = note();
  confirmOk(n);
  expect(n.scaleOk).toBeUndefined();
});

test('confirming an in-scale unsure note does not set scaleOk', () => {
  const { note: ok } = confirmOk(note({ midi: 60, unsure: true }));
  expect(ok.unsure).toBe(false);
  expect(ok.scaleOk).toBeUndefined();
});

test('changing the pitch clears the confirmation', () => {
  const ok = confirmOk(note()).note;
  for (const edited of [shiftSemitones(ok, 12).note, setOctave(ok, 0).note, setSyllable(ok, 11).note]) {
    expect(edited.scaleOk).toBe(false);
    expect(outOfScale(edited)).toBe(true);
  }
});

test('a confirmed note still needs checking if the string cannot play it', () => {
  const ok = confirmOk(note({ s: 1 })).note; // B3 is below the open E4 string
  expect(outOfScale(ok)).toBe(false);
  expect(needsCheck(ok)).toBe(true);
});
test('guitar chromatic notes are allowed while uncertainty and invalid frets still need checking', () => {
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:standard' });
  expect(outOfScale(note())).toBe(false);
  expect(needsCheck(note())).toBe(false);
  expect(needsCheck(note({ unsure: true }))).toBe(true);
  expect(needsCheck(note({ tagUnsure: true }))).toBe(true);
  expect(needsCheck(note({ s: 1 }))).toBe(true);
});
test('guitar position editing follows tuning and rejects frets outside the instrument', () => {
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:standard' });
  const original = note({ s: 2 });
  expect(setGuitarPosition(original, 6, 10)?.note).toMatchObject({ s: 6, midi: 50 });
  expect(setGuitarPosition(original, 1, 20)).toBeNull();
  expect(setGuitarPosition(original, 7, 0)).toBeNull();
  expect(original.s).toBe(2);
});
test('guitar tunings map to the matching open strings', () => {
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:drop_d' });
  expect(fretOf(38, 6)).toBe(0);
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:eb' });
  expect(fretOf(63, 1)).toBe(0);
});
test('capo changes playable fret positions and resets for old sections', () => {
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:standard', capo: 2 });
  expect(fretOf(66, 1)).toBe(0);
  expect(fretOf(64, 1)).toBe(-2);
  expect(setGuitarPosition(note(), 1, 3)?.note.midi).toBe(69);
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:standard' });
  expect(fretOf(64, 1)).toBe(0);
});

test('simultaneous notes use distinct strings and a compact fingering', () => {
  setScoreContext({ instrument: 'guitar', tuningKey: 'guitar:standard', capo: 2 });
  const midis = [52, 57, 62, 66];
  const strings = assignStrings(midis.map((midi) => ({ midi, startMs: 0, tag: null })));
  expect(new Set(strings).size).toBe(midis.length);
  const frets = midis.map((midi, index) => fretOf(midi, strings[index]));
  expect(frets.every((fret) => fret >= 0)).toBe(true);
  expect(Math.max(...frets)).toBeLessThanOrEqual(4);
});
