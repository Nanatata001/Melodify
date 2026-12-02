/**
 * Synthesised audio for the score workspace, rendered in JS and encoded as 16-bit mono WAV.
 *
 * - demoOriginal(): a stand-in "recording" for demo sections that have no audio file. It is built
 *   from the transcription as it came back (origNotes): plucked tones with a decaying envelope, a
 *   quiet open-string drone like a real phin, and slight timing jitter, so it does not sound like
 *   the clean note render.
 * - notesRender(): the CURRENT (edited) notes, clean, so the player can check an edit by ear.
 * - toneUri(): one plucked note, for tapping a note or the editor's "ฟัง".
 *
 * Every clip starts LEAD seconds in; beat 0 is at `start` in the returned ClipSource.
 * Web gets a Blob object URL; native writes the file into the cache directory (expo-file-system).
 */
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { midiToHz, type Note } from './music';
import { noteEndMs, noteStartMs, sectionDurationMs } from './time-map';

export type ClipSource = { uri: string; start: number };

const SR = 22050;
const LEAD = 0.05;
const TAIL = 1.5;

// ------------------------------------------------------------ synthesis

const TBL = 4096;
const SINE = (() => {
  const t = new Float32Array(TBL);
  for (let i = 0; i < TBL; i++) t[i] = Math.sin((2 * Math.PI * i) / TBL);
  return t;
})();

/** harmonic amplitudes of the pluck; higher ones die away faster, like a closing low-pass */
const PLUCK_H = [1, 0.5, 0.32, 0.2, 0.12];

function pluckInto(out: Float32Array, t0: number, midi: number, len: number, peak: number) {
  const f = midiToHz(midi);
  const start = Math.max(0, Math.round(t0 * SR));
  const n = Math.min(out.length - start, Math.ceil(len * SR));
  if (n <= 0) return;
  const attack = Math.round(0.004 * SR);
  const k = Math.log(1000) / len; // reach -60 dB at the end of `len`
  for (let h = 0; h < PLUCK_H.length; h++) {
    const fh = f * (h + 1);
    if (fh > SR / 2 - 500) break;
    const amp = peak * PLUCK_H[h];
    const dec = Math.exp(-(k * (1 + 0.7 * h)) / SR);
    const step = (fh / SR) * TBL;
    let phase = 0;
    let env = amp;
    for (let i = 0; i < n; i++) {
      const a = i < attack ? (amp * i) / attack : env;
      out[start + i] += a * SINE[(phase | 0) & (TBL - 1)];
      phase += step;
      if (i >= attack) env *= dec;
      if (env < 1e-5 && i > attack) break;
    }
  }
}

function droneInto(out: Float32Array, midi: number, amp: number) {
  // a soft saw-ish open string: a few harmonics at 1/k, slight vibrato-free sustain
  const f = midiToHz(midi);
  for (let h = 1; h <= 5; h++) {
    const fh = f * h;
    if (fh > 900) break;
    const step = (fh / SR) * TBL;
    const a = amp / h;
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      out[i] += a * SINE[(phase | 0) & (TBL - 1)];
      phase += step;
    }
  }
  // fade in/out so the clip does not click
  const fade = Math.round(0.08 * SR);
  for (let i = 0; i < fade && i < out.length; i++) {
    const g = i / fade;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
}

/** Notes play at their real startMs/endMs (old data: from beats), so the render lines up 1:1 with the original. */
function render(notes: Note[], bpm: number, beats: number, recording: boolean, includeDrone = true): Float32Array {
  const out = new Float32Array(Math.ceil((LEAD + sectionDurationMs(notes, bpm, beats) / 1000 + TAIL) * SR));
  let seed = 11;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (const n of notes) {
    const jitter = recording ? (rnd() - 0.5) * 0.03 : 0;
    const t = LEAD + noteStartMs(n, bpm) / 1000 + jitter;
    const len = Math.min(1.8, (noteEndMs(n, bpm) - noteStartMs(n, bpm)) / 1000 + 0.6);
    // h/p notes are not plucked, so they sound softer
    pluckInto(out, t, n.midi, len, n.tag ? 0.16 : 0.3);
  }
  if (recording && includeDrone) {
    const drone = new Float32Array(out.length);
    droneInto(drone, 52, 0.03);
    droneInto(drone, 59, 0.02);
    for (let i = 0; i < out.length; i++) out[i] += drone[i];
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.95) {
    const g = 0.95 / peak;
    for (let i = 0; i < out.length; i++) out[i] *= g;
  }
  return out;
}

/** 16-bit PCM mono WAV. */
export function encodeWav(samples: Float32Array, sampleRate = SR): ArrayBuffer {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return buf;
}

// ------------------------------------------------------------ playable URIs

/** one live clip per slot; a new key for the slot frees the old one */
const slots = new Map<string, { key: string; uri: Promise<string> }>();

function release(uri: string) {
  try {
    if (Platform.OS === 'web') URL.revokeObjectURL(uri);
    else {
      const f = new File(uri);
      if (f.exists) f.delete();
    }
  } catch {
    // already gone
  }
}

let fileSeq = 0;

async function toUri(wav: ArrayBuffer): Promise<string> {
  if (Platform.OS === 'web') return URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  const f = new File(Paths.cache, `melodify-${Date.now().toString(36)}-${fileSeq++}.wav`);
  f.create({ overwrite: true });
  await f.write(new Uint8Array(wav));
  return f.uri;
}

const yieldFrame = () => new Promise<void>((r) => setTimeout(r, 0));

function clip(slot: string, key: string, make: () => Float32Array): Promise<string> {
  const cur = slots.get(slot);
  if (cur?.key === key) return cur.uri;
  const uri = (async () => {
    await yieldFrame(); // let the tap that asked for audio paint first
    return toUri(encodeWav(make()));
  })();
  slots.set(slot, { key, uri });
  if (cur) cur.uri.then(release, () => {});
  uri.catch(() => {
    if (slots.get(slot)?.uri === uri) slots.delete(slot);
  });
  return uri;
}

/** Cheap content key for a note list (changes whenever pitch, time, length or tag change). */
export const notesSignature = (notes: Note[]) =>
  notes.map((n) => `${n.midi}@${n.beat}:${n.dur}${n.tag ?? ''}|${n.startMs ?? ''}-${n.endMs ?? ''}`).join(',');

/** Stand-in original recording for a section without an audio file. */
export async function demoOriginal(sectionId: string, origNotes: Note[], bpm: number, beats: number, instrument: 'phin' | 'guitar' = 'phin'): Promise<ClipSource> {
  const key = `${notesSignature(origNotes)}|${bpm}|${beats}|${instrument}`;
  const uri = await clip(`orig:${sectionId}`, key, () => render(origNotes, bpm, beats, true, instrument === 'phin'));
  return { uri, start: LEAD };
}

/** Clean render of the current notes ("เสียงโน้ต"). */
export async function notesRender(sectionId: string, notes: Note[], bpm: number, beats: number): Promise<ClipSource> {
  const key = `${notesSignature(notes)}|${bpm}|${beats}`;
  const uri = await clip(`notes:${sectionId}`, key, () => render(notes, bpm, beats, false));
  return { uri, start: LEAD };
}

const tones = new Map<number, Promise<string>>();

/** A single plucked note, cached per pitch. */
export function toneUri(midi: number): Promise<string> {
  let u = tones.get(midi);
  if (!u) {
    u = (async () => {
      const out = new Float32Array(Math.ceil(1.4 * SR));
      pluckInto(out, 0.01, midi, 1.2, 0.4);
      return toUri(encodeWav(out));
    })();
    u.catch(() => tones.delete(midi));
    tones.set(midi, u);
  }
  return u;
}
