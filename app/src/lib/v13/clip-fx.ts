/**
 * Studio effects that rewrite a clip's sound (web). The clip is rendered as it plays, processed, and handed
 * back as a new WAV, so playback, export and transcription all hear the same thing and undo is the old file.
 */
import { extractPeaksFromSamples } from '@/lib/v13/audio-engine';
import { encodeWav, renderProjectAudio, WAV_SAMPLE_RATE } from '@/lib/v13/export-wav';
import type { StudioClip, StudioProject } from '@/types/v13';

export type ClipFx = 'denoise' | 'compress' | 'reverse' | 'reverb' | 'normalize' | 'pitch';

const REVERB_SEC = 1.5;

/** Let the page paint and take clicks between slices of a long computation. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

const hann = (size: number) => Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));

/** Change pitch, keep length: WSOLA time-stretch by the pitch ratio, then resample back to the old length. */
export async function shiftPitch(channels: readonly Float32Array[], semitones: number): Promise<Float32Array[]> {
  const ratio = 2 ** (semitones / 12);
  const size = 2048;
  const hop = size / 2;
  const reach = 512; // ±11.6 ms: a full period of the lowest guitar string
  const window = hann(size);
  const length = channels[0].length;
  const input = channels.map((channel) => {
    const padded = new Float32Array(length + size * 4);
    padded.set(channel, size);
    return padded;
  });
  const total = input[0].length;
  const mono = input.length > 1 ? input[0].map((v, i) => v + input[1][i]) : input[0];
  const stretched = input.map(() => new Float32Array(Math.ceil(total * ratio) + size * 2));

  let previous = 0;
  for (let frame = 0; ; frame++) {
    const center = Math.round(frame * hop / ratio);
    if (center + reach + size > total) break;
    let from = center;
    if (frame) {
      // Take the slice that best continues the previous one, so waveforms line up in the cross-fade.
      const target = previous + hop;
      const score = (at: number) => {
        let dot = 0;
        let energy = 1e-9;
        for (let i = 0; i < hop; i += 4) {
          dot += mono[target + i] * mono[at + i];
          energy += mono[at + i] * mono[at + i];
        }
        return dot / Math.sqrt(energy);
      };
      let best = -Infinity;
      const scan = (low: number, high: number, step: number) => {
        for (let at = Math.max(0, low); at <= high; at += step) {
          const value = score(at);
          if (value > best) { best = value; from = at; }
        }
      };
      if (target + hop <= total) {
        scan(center - reach, center + reach, 4);
        scan(from - 3, from + 3, 1);
      }
    }
    for (let c = 0; c < input.length; c++) {
      const out = stretched[c];
      for (let i = 0; i < size; i++) out[frame * hop + i] += input[c][from + i] * window[i];
    }
    previous = from;
    if (frame % 256 === 255) await breathe();
  }

  return stretched.map((source) => {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const at = (i + size) * ratio;
      const k = Math.floor(at);
      const x = at - k;
      const [a, b, c, d] = [source[k - 1], source[k], source[k + 1] ?? 0, source[k + 2] ?? 0];
      // 4-point cubic (Catmull-Rom)
      out[i] = b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)));
    }
    return out;
  });
}

/** In-place radix-2 FFT. */
function createFft(size: number) {
  const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
  const sin = Float32Array.from({ length: size / 2 }, (_, i) => Math.sin(2 * Math.PI * i / size));
  return (re: Float32Array, im: Float32Array) => {
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * stride];
          const s = -sin[k * stride];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * c - im[b] * s;
          const ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}

/** Reduce steady noise using a half-second sample at timeline speed. */
export async function reduceNoise(channels: readonly Float32Array[], sampleOffset: number, strength = 20): Promise<Float32Array[]> {
  const size = 2048;
  const hop = size / 4;
  const half = size / 2;
  const window = hann(size);
  const fft = createFft(size);
  const length = channels[0].length;
  const [left, right = left] = channels;
  const frames = Math.ceil((length + size) / hop);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const power = new Float32Array(half + 1);
  // Left and right travel as one complex signal: one FFT per frame, and an equal gain on bins k and -k keeps them apart.
  const analyse = (start: number) => {
    for (let i = 0; i < size; i++) {
      re[i] = (left[start + i] ?? 0) * window[i];
      im[i] = (right[start + i] ?? 0) * window[i];
    }
    fft(re, im);
    let sum = 0;
    for (let k = 0; k <= half; k++) {
      const mirror = (size - k) % size;
      power[k] = re[k] ** 2 + im[k] ** 2 + re[mirror] ** 2 + im[mirror] ** 2;
      sum += power[k];
    }
    return sum;
  };

  const sampleStart = Math.round(sampleOffset * WAV_SAMPLE_RATE);
  const sampleEnd = sampleStart + Math.round(0.5 * WAV_SAMPLE_RATE);
  if (sampleStart < 0 || sampleEnd > length) throw new Error('Noise sample is outside the clip');
  const noise = new Float32Array(half + 1);
  let count = 0;
  for (let start = sampleStart; start + size <= sampleEnd; start += hop) {
    analyse(start);
    for (let k = 0; k <= half; k++) noise[k] += power[k];
    count++;
  }
  if (!count) throw new Error('Noise sample is too short');
  for (let k = 0; k <= half; k++) noise[k] /= count;
  const floor = 10 ** (-strength / 20);
  await breathe();

  const gains = new Float32Array(half + 1).fill(1);
  const outLeft = new Float32Array(length);
  const outRight = new Float32Array(length);
  for (let frame = 0; frame < frames; frame++) {
    analyse(frame * hop - size + hop);
    for (let k = 0; k <= half; k++) {
      const wanted = power[k] > 0 ? Math.max(floor, 1 - 3 * noise[k] / power[k]) : 1;
      // Open at once for a new note, close slowly so the hiss does not twitter.
      gains[k] = Math.max(wanted, gains[k] * 0.8);
      const mirror = (size - k) % size;
      re[k] *= gains[k];
      im[k] *= gains[k];
      if (mirror !== k) {
        re[mirror] *= gains[k];
        im[mirror] *= gains[k];
      }
    }
    // Inverse FFT = forward FFT with real and imaginary parts swapped.
    fft(im, re);
    const start = frame * hop - size + hop;
    for (let i = Math.max(0, -start); i < size && start + i < length; i++) {
      const scale = window[i] / (size * 1.5); // squared Hann windows at 75% overlap add up to 1.5
      outLeft[start + i] += re[i] * scale;
      outRight[start + i] += im[i] * scale;
    }
    if (frame % 256 === 255) await breathe();
  }
  return channels.length > 1 ? [outLeft, outRight] : [outLeft];
}

/** Run a rendered buffer through Web Audio's own nodes. */
async function throughNode(
  buffer: AudioBuffer, frames: number, build: (context: OfflineAudioContext, source: AudioNode) => void,
): Promise<AudioBuffer> {
  const context = new OfflineAudioContext(2, frames, WAV_SAMPLE_RATE);
  const source = context.createBufferSource();
  source.buffer = buffer;
  build(context, source);
  source.start();
  return context.startRendering();
}

const compress = (buffer: AudioBuffer) => throughNode(buffer, buffer.length, (context, source) => {
  const node = context.createDynamicsCompressor();
  node.threshold.value = -24;
  node.knee.value = 12;
  node.ratio.value = 4;
  node.attack.value = 0.005;
  node.release.value = 0.15;
  source.connect(node).connect(context.destination);
});

const reverb = (buffer: AudioBuffer) => {
  const tail = Math.round(REVERB_SEC * WAV_SAMPLE_RATE);
  return throughNode(buffer, buffer.length + tail, (context, source) => {
    const impulse = context.createBuffer(2, tail, WAV_SAMPLE_RATE);
    for (let c = 0; c < 2; c++) {
      const data = impulse.getChannelData(c);
      for (let i = 0; i < tail; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / tail) ** 3;
    }
    const room = context.createConvolver();
    room.buffer = impulse;
    const wet = context.createGain();
    wet.gain.value = 0.35;
    source.connect(context.destination);
    source.connect(room).connect(wet).connect(context.destination);
  });
};

const channelsOf = (buffer: AudioBuffer) => [buffer.getChannelData(0), buffer.getChannelData(1)];

function normalize(channels: Float32Array[]) {
  let peak = 0;
  for (const channel of channels) for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
  const gain = peak > 0 ? 10 ** (-1 / 20) / peak : 1; // -1 dBFS
  return channels.map((channel) => channel.map((sample) => sample * gain));
}

/** What a clip becomes once its sound is rewritten: the file starts at the clip's own start, unstretched. */
export type RenderedClip = { wav: Uint8Array<ArrayBuffer>; duration: number; peaks: number[] };

function finish(channels: Float32Array[]): RenderedClip {
  return {
    wav: encodeWav(channels, 'none'),
    duration: channels[0].length / WAV_SAMPLE_RATE,
    peaks: extractPeaksFromSamples(channels[0], 2000),
  };
}

function render(project: StudioProject, clips: StudioClip[]) {
  const layer = { ...project.layers[0], volume: 1, muted: false, solo: false, channelMode: 'stereo' as const, clips };
  return renderProjectAudio({ ...project, eq: undefined, layers: [layer] }, { notes: [] });
}

/** Gain, fades and silence stay settings on the clip, so they are left out of the new file. */
export async function applyClipFx(project: StudioProject, clip: StudioClip, fx: ClipFx, semitones = 0, sampleOffset = 0, strength = 20): Promise<RenderedClip> {
  const plain = { ...clip, startSec: 0, gain: 1, silenced: false, fadeIn: false, fadeOut: false };
  const buffer = await render(project, [plain]);
  if (fx === 'compress') return finish(channelsOf(await compress(buffer)));
  if (fx === 'reverb') return finish(channelsOf(await reverb(buffer)));
  const channels = channelsOf(buffer);
  if (fx === 'reverse') return finish(channels.map((channel) => channel.slice().reverse()));
  if (fx === 'normalize') return finish(normalize(channels));
  if (fx === 'denoise') return finish(await reduceNoise(channels, sampleOffset, strength));
  return finish(await shiftPitch(channels, semitones));
}

export const PREVIEW_SEC = 8;

/** A few seconds of what the effect would give, heard through the clip's own track and the EQ. Changes nothing. */
export async function renderFxPreview(
  project: StudioProject, clip: StudioClip, at: number, fx: ClipFx, semitones = 0, sampleOffset = 0, strength = 20,
): Promise<AudioBuffer> {
  const duration = Math.min(PREVIEW_SEC, clip.duration);
  const start = Math.max(0, Math.min(at, clip.duration - duration));
  // These two depend on the whole clip (its loudest peak, its end); the rest only need the part that is heard.
  const whole = fx === 'normalize' || fx === 'reverse';
  const part = whole ? clip : { ...clip, trimStart: clip.trimStart + start * clip.stretchRate, duration };
  const { wav, duration: rendered } = await applyClipFx(project, part, fx, semitones, sampleOffset - start, strength);
  const uri = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  const layer = project.layers.find((l) => l.clips.some((c) => c.id === clip.id)) ?? project.layers[0];
  try {
    return await renderProjectAudio({ ...project, layers: [{ ...layer, muted: false, solo: false, clips: [{
      ...clip, uri, startSec: 0, trimStart: whole ? start : 0, stretchRate: 1, duration: whole ? duration : rendered,
      silenced: false, fadeIn: false, fadeOut: false,
    }] }] }, { notes: [] });
  } finally {
    URL.revokeObjectURL(uri);
  }
}

/** Mix a layer's clips into one, gaps, gains and fades included. */
export async function joinClips(project: StudioProject, clips: StudioClip[]): Promise<RenderedClip & { startSec: number }> {
  const startSec = Math.min(...clips.map((clip) => clip.startSec));
  const buffer = await render(project, clips.map((clip) => ({ ...clip, startSec: clip.startSec - startSec })));
  return { ...finish(channelsOf(buffer)), startSec };
}
