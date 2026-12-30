import { chordNotes, type BridgeSheet } from '@/lib/v13/score-bridge';

const TICKS_PER_BEAT = 480;

function variableLength(value: number): number[] {
  if (value > 0x0fffffff) throw new RangeError('MIDI delta out of range');
  const bytes = [value & 0x7f];
  while ((value >>>= 7) > 0) bytes.unshift((value & 0x7f) | 0x80);
  return bytes;
}

export function exportSheetToMidi(sheet: Pick<BridgeSheet, 'bpm' | 'notes' | 'chords'>): Uint8Array<ArrayBuffer> {
  const bpm = sheet.bpm || 108;
  const tempo = Math.max(1, Math.min(0xffffff, Math.round(60000000 / bpm)));
  const ticks = (ms: number) => Math.round(ms * bpm * TICKS_PER_BEAT / 60000);
  const events: { tick: number; status: number; pitch: number; velocity: number }[] = [];
  // Chords get a channel of their own, softer, so they never cut a tune note of the same pitch.
  for (const [channel, velocity, notes] of [[0, 96, sheet.notes], [1, 64, chordNotes(sheet)]] as const) {
    for (const note of notes) {
      const pitch = Math.round(note.midi);
      if (!Number.isFinite(pitch) || pitch < 0 || pitch > 127) continue;
      const start = ticks(note.start_ms);
      events.push({ tick: start, status: 0x90 + channel, pitch, velocity });
      events.push({ tick: Math.max(start + 1, ticks(note.end_ms)), status: 0x80 + channel, pitch, velocity: 0 });
    }
  }
  events.sort((a, b) => a.tick - b.tick || a.status - b.status);

  const track = [0, 0xff, 0x51, 3, tempo >>> 16, (tempo >>> 8) & 0xff, tempo & 0xff];
  let previous = 0;
  for (const { tick, status, pitch, velocity } of events) {
    track.push(...variableLength(tick - previous), status, pitch, velocity);
    previous = tick;
  }
  track.push(0, 0xff, 0x2f, 0);

  const bytes = new Uint8Array(22 + track.length);
  bytes.set([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, TICKS_PER_BEAT >>> 8, TICKS_PER_BEAT & 0xff,
    0x4d, 0x54, 0x72, 0x6b]);
  new DataView(bytes.buffer).setUint32(18, track.length);
  bytes.set(track, 22);
  return bytes;
}
