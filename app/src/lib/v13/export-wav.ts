import { getApiBase } from '@/lib/api';
import { midiToHz } from '@/lib/music';
import { connectClip, createEq, resolvePlayableClips } from '@/lib/v13/audio-engine';
import { getV13AuthHeaders } from '@/lib/v13/backend-bridge';
import type { BridgeSheet } from '@/lib/v13/score-bridge';
import type { StudioInstrument, StudioProject } from '@/types/v13';

export type WavLoudness = 'none' | 'minus14';
export const WAV_SAMPLE_RATE = 44100;

// BS.1770 K-weighting shelf and RLB high-pass, transformed for 44.1 kHz.
const K_SHELF = [1.53084123005, -2.65097999515, 1.16907907992, -1.66365511326, 0.71259542807];
const K_HIGH_PASS = [1, -2, 1, -1.98916967363, 0.98919903579];

export function measureIntegratedLufs(channels: readonly Float32Array[]): number {
  const step = WAV_SAMPLE_RATE / 10;
  const length = channels[0]?.length ?? 0;
  if (!length) return -Infinity;
  // A short export is zero-padded to one 400 ms gating block.
  const sections = new Float64Array(Math.max(4, Math.floor(length / step)));
  const [sb0, sb1, sb2, sa1, sa2] = K_SHELF;
  const [hb0, hb1, hb2, ha1, ha2] = K_HIGH_PASS;
  for (const channel of channels) {
    // Both filters are written out: a call per sample froze the page for over a second on a full song.
    let s1 = 0, s2 = 0, h1 = 0, h2 = 0;
    for (let section = 0; section < sections.length; section++) {
      let energy = 0;
      const end = (section + 1) * step;
      for (let frame = section * step; frame < end; frame++) {
        const sample = channel[frame] ?? 0;
        const shelved = sb0 * sample + s1;
        s1 = sb1 * sample - sa1 * shelved + s2;
        s2 = sb2 * sample - sa2 * shelved;
        const weighted = hb0 * shelved + h1;
        h1 = hb1 * shelved - ha1 * weighted + h2;
        h2 = hb2 * shelved - ha2 * weighted;
        energy += weighted * weighted;
      }
      sections[section] += energy;
    }
  }
  const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
  const blocks: number[] = [];
  for (let i = 3; i < sections.length; i++) {
    const power = (sections[i - 3] + sections[i - 2] + sections[i - 1] + sections[i]) / (4 * step);
    if (lufs(power) > -70) blocks.push(power);
  }
  if (!blocks.length) return -Infinity;
  const mean = (powers: number[]) => powers.reduce((sum, power) => sum + power, 0) / powers.length;
  const relativeGate = mean(blocks) / 10;
  return lufs(mean(blocks.filter((power) => power > relativeGate)));
}

/** Gain that reaches the loudness without passing its peak ceiling. */
export function loudnessGain(channels: readonly Float32Array[], loudness: WavLoudness): number {
  let peak = 0;
  for (const channel of channels) {
    for (let frame = 0; frame < channel.length; frame++) {
      const size = Math.abs(channel[frame]);
      if (size > peak) peak = size;
    }
  }
  const measured = loudness === 'minus14' ? measureIntegratedLufs(channels) : -Infinity;
  const targetGain = Number.isFinite(measured) ? 10 ** ((-14 - measured) / 20) : 1;
  const peakLimit = loudness === 'minus14' ? 10 ** (-1 / 20) : 1;
  return Math.min(targetGain, peakLimit / peak);
}

export function encodeWav(channels: readonly Float32Array[], loudness: WavLoudness): Uint8Array<ArrayBuffer> {
  const frames = channels[0].length;
  const gain = loudnessGain(channels, loudness);
  const byteCount = frames * channels.length * 2;
  const bytes = new Uint8Array(44 + byteCount);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, 36 + byteCount, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, WAV_SAMPLE_RATE, true);
  view.setUint32(28, WAV_SAMPLE_RATE * channels.length * 2, true);
  view.setUint16(32, channels.length * 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, byteCount, true);
  const count = channels.length;
  const pcm = new Int16Array(bytes.buffer, 44); // little-endian, like every device the app runs on
  for (let c = 0; c < count; c++) {
    const channel = channels[c];
    for (let frame = 0, at = c; frame < frames; frame++, at += count) {
      const sample = channel[frame] * gain;
      pcm[at] = Math.round(sample * (sample < 0 ? 32768 : 32767));
    }
  }
  return bytes;
}

// Matches audio-engine playNote; its live Web Audio graph is private.
function scheduleNote(context: OfflineAudioContext, instrument: StudioInstrument, note: BridgeSheet['notes'][number]) {
  const start = note.start_ms / 1000;
  const length = (note.end_ms - note.start_ms) / 1000;
  const frequency = midiToHz(note.midi);
  const oscillator = context.createOscillator();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  oscillator.frequency.setValueAtTime(frequency, start);
  if (instrument === 'guitar') {
    oscillator.type = 'sawtooth';
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3400, frequency * 5.2), start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, frequency * 1.6), start + length);
  } else if (instrument === 'phin') {
    oscillator.type = 'triangle';
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(Math.min(4200, frequency * 2.8), start);
    filter.Q.value = 1.4;
  } else {
    oscillator.type = 'sine';
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3000, start);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(0.28, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(0.12, length));
  oscillator.connect(filter).connect(gain).connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + Math.max(0.14, length + 0.02));
}

/** Mix the project down: its clips, else the source recording, else the notes. */
export async function renderProjectAudio(project: StudioProject, sheet: Pick<BridgeSheet, 'notes'>): Promise<AudioBuffer> {
  const clips = project.layers.flatMap((layer) => layer.clips);
  const fallbackUri = clips.length ? null : project.sourceAudioUri;
  const notes = clips.length || fallbackUri ? [] : sheet.notes;
  const decoder = new OfflineAudioContext(2, 1, WAV_SAMPLE_RATE);
  const decoded = new Map<string, Promise<AudioBuffer>>();
  const decode = (uri: string) => {
    let pending = decoded.get(uri);
    if (!pending) {
      pending = (async () => {
        const page = globalThis.location?.href;
        const url = new URL(uri, page);
        const isHttp = url.protocol === 'https:' || url.protocol === 'http:';
        const base = getApiBase() || page;
        const isApiUrl = isHttp && base && url.origin === new URL(base, page).origin;
        const response = await fetch(uri, isHttp ? {
          credentials: isApiUrl ? 'include' : 'same-origin',
          headers: isApiUrl ? getV13AuthHeaders() : undefined,
        } : undefined);
        if (!response.ok) throw new Error('Audio fetch failed (' + response.status + ')');
        return decoder.decodeAudioData(await response.arrayBuffer());
      })();
      decoded.set(uri, pending);
    }
    return pending;
  };
  // Resolve missing audio alongside playable clips so an incomplete mix fails before saving.
  const missingUri = 'melodify:missing-audio';
  const playable = resolvePlayableClips(project.layers.map((layer) => ({
    ...layer,
    clips: layer.clips.map((clip) => ({ ...clip, uri: clip.uri || missingUri })),
  })));
  const sources = await Promise.all(playable.map(async (clip) => {
    if (clip.uri === missingUri) throw new Error('Missing audio');
    const buffer = await decode(clip.uri);
    const span = Math.min(clip.duration * clip.stretchRate, buffer.duration - clip.trimStart);
    return { ...clip, buffer, span };
  }));
  if (fallbackUri) {
    const buffer = await decode(fallbackUri);
    sources.push({
      layerId: '', clipId: '', uri: fallbackUri, buffer, span: buffer.duration, duration: buffer.duration,
      startSec: 0, gain: 1, trimStart: 0, stretchRate: 1,
    });
  }
  let seconds = 0;
  for (const clip of clips) seconds = Math.max(seconds, clip.startSec + clip.duration);
  for (const source of sources) seconds = Math.max(seconds, source.startSec + source.span / source.stretchRate);
  for (const note of notes) seconds = Math.max(seconds, note.start_ms / 1000 + 0.14, note.end_ms / 1000 + 0.02);
  const frames = Math.ceil(seconds * WAV_SAMPLE_RATE);
  if (!Number.isSafeInteger(frames) || frames <= 0 || frames * 4 > 0xffffffff - 36) {
    throw new Error('Invalid WAV duration');
  }
  const context = new OfflineAudioContext(2, frames, WAV_SAMPLE_RATE);
  let out: AudioNode = context.destination;
  if (project.eq) {
    const eq = createEq(context, out);
    eq.set(project.eq);
    out = eq.input;
  }
  for (const clip of sources) {
    if (clip.span <= 0) continue;
    const source = context.createBufferSource();
    source.buffer = clip.buffer;
    source.playbackRate.value = clip.stretchRate;
    connectClip(context, source, clip, out, { when: clip.startSec });
    source.start(clip.startSec, clip.trimStart, clip.span);
  }
  for (const note of notes) scheduleNote(context, project.instrument, note);
  return context.startRendering();
}

export async function exportProjectToWav(
  project: StudioProject, sheet: Pick<BridgeSheet, 'notes'>, loudness: WavLoudness,
): Promise<Uint8Array<ArrayBuffer>> {
  const rendered = await renderProjectAudio(project, sheet);
  return encodeWav([rendered.getChannelData(0), rendered.getChannelData(1)], loudness);
}
