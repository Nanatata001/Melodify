/**
 * Studio effects that rewrite a clip's sound (web). The clip is rendered as it plays, processed, and handed
 * back as a new WAV, so playback, export and transcription all hear the same thing and undo is the old file.
 */
import { extractPeaksFromSamples } from '@/lib/v13/audio-engine';
import type { DspJob } from '@/lib/v13/clip-dsp.worker';
import { encodeWav, renderProjectAudio, WAV_SAMPLE_RATE } from '@/lib/v13/export-wav';
import type { StudioClip, StudioProject } from '@/types/v13';

export type ClipFx = 'denoise' | 'compress' | 'reverse' | 'reverb' | 'normalize' | 'pitch';

const REVERB_SEC = 1.5;

/** Run the heavy maths off the page's thread. The channels are copied in: some browsers refuse to give up an AudioBuffer's memory. */
function inWorker(job: DspJob): Promise<Float32Array[]> {
  // Expo bundles the worker only when it is written exactly like this (docs: SDK 58, Metro, Web workers).
  const worker = new Worker(new URL('./clip-dsp.worker', window.location.href));
  return new Promise<Float32Array[]>((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = (event) => reject(new Error(event.message || 'Audio worker failed'));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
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
  if (fx === 'denoise') return finish(await inWorker({ fx, channels, sampleOffset, strength }));
  return finish(await inWorker({ fx, channels, semitones }));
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
