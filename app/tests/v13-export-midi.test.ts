import { exportSheetToMidi } from '@/lib/v13/export-midi';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';

function readEvents(bytes: Uint8Array) {
  const events: number[][] = [];
  let tick = 0;
  let pos = 22;
  while (pos < bytes.length) {
    let delta = 0;
    let byte: number;
    do {
      byte = bytes[pos++];
      delta = (delta << 7) | (byte & 0x7f);
    } while (byte & 0x80);
    tick += delta;
    const status = bytes[pos++];
    if (status === 0xff) {
      const type = bytes[pos++];
      const length = bytes[pos++];
      events.push([tick, status, type, ...bytes.slice(pos, pos + length)]);
      pos += length;
    } else {
      events.push([tick, status, bytes[pos++], bytes[pos++]]);
    }
  }
  return events;
}

test('writes a format-0 SMF with tempo, note pairs and a rest as delta time', () => {
  const sheet = compositionItemsToSheet([
    { id: '1', type: 'note', midi: 60, dur: 1 },
    { id: '2', type: 'rest', dur: 0.5 },
    { id: '3', type: 'note', midi: 67, dur: 0.5 },
  ], { bpm: 120 });
  const bytes = exportSheetToMidi(sheet);
  const view = new DataView(bytes.buffer);
  expect(view.getUint32(0)).toBe(0x4d546864);
  expect(view.getUint32(4)).toBe(6);
  expect(view.getUint16(8)).toBe(0);
  expect(view.getUint16(10)).toBe(1);
  expect(view.getUint16(12)).toBe(480);
  expect(view.getUint32(14)).toBe(0x4d54726b);
  expect(view.getUint32(18)).toBe(bytes.length - 22);

  expect(readEvents(bytes)).toEqual([
    [0, 0xff, 0x51, 0x07, 0xa1, 0x20],
    [0, 0x90, 60, 96], [480, 0x80, 60, 0],
    [720, 0x90, 67, 96], [960, 0x80, 67, 0],
    [960, 0xff, 0x2f],
  ]);
});

test('chords play on their own channel, one after another, under the tune', () => {
  const bytes = exportSheetToMidi(compositionItemsToSheet([
    { id: 'am', type: 'chord', chord: 'Am', dur: 1 },
    { id: 'c', type: 'chord', chord: 'C', dur: 1 },
    { id: 'n', type: 'note', midi: 57, dur: 2 },
  ], { bpm: 120 }));
  const notes = readEvents(bytes).filter(([, status]) => status < 0xf0);
  expect(notes.filter(([, status]) => status === 0x90 || status === 0x80)).toEqual([[0, 0x90, 57, 96], [960, 0x80, 57, 0]]);
  expect(notes.filter(([, status]) => status === 0x91).map(([tick, , pitch]) => [tick, pitch]))
    .toEqual([[0, 57], [0, 60], [0, 64], [480, 48], [480, 52], [480, 55]]);
  expect(notes.filter(([, status]) => status === 0x81).map(([tick]) => tick)).toEqual([480, 480, 480, 960, 960, 960]);
});
