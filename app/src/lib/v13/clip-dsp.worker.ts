import { reduceNoise, shiftPitch } from './clip-dsp';

export type DspJob = { channels: Float32Array[] } & (
  { fx: 'denoise'; sampleOffset: number; strength: number } | { fx: 'pitch'; semitones: number }
);

self.onmessage = ({ data }: MessageEvent<DspJob>) => {
  const channels = data.fx === 'denoise'
    ? reduceNoise(data.channels, data.sampleOffset, data.strength) : shiftPitch(data.channels, data.semitones);
  self.postMessage(channels, { transfer: channels.map((channel) => channel.buffer) });
};
