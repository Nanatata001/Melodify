/**
 * Melody Studio v1.3 — Cross-Platform Audio Engine (React Native `expo-audio` + Web Audio API)
 *
 * Key guarantees (preventing regressions fixed on web):
 * - Playback speed strictly clamped to [0.5, 1.25] (V13_MIN_PLAYBACK_RATE..V13_MAX_PLAYBACK_RATE).
 * - Master volume allows 0 (true mute) via Number.isFinite instead of truthy fallback.
 * - Web Audio `AudioBufferSourceNode.start(when, offset, bufferSpan)` passes source-buffer
 *   seconds (NOT divided by playbackRate).
 * - Includes plucked Phin + Guitar synth audition voices, A-B loop, high-frequency playhead
 *   ticks (`onTimeUpdate`), and waveform peak extraction.
 */
import type { AudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import { getApiBase } from '@/lib/api';
import { midiToHz } from '@/lib/music';
import { getV13AuthHeaders } from '@/lib/v13/backend-bridge';
import { clampMasterVolume, clampPlaybackRate } from '@/state/v13-store';
import type { ChannelMode, EqSettings, StudioInstrument, StudioLayer } from '@/types/v13';

function loadCreateAudioPlayer(): ((source: { uri: string }) => AudioPlayer) | null {
  try {
    // Lazy-require so web & Jest never execute native ExpoAudio module initialization.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-audio') as { createAudioPlayer?: (source: { uri: string }) => AudioPlayer };
    return mod.createAudioPlayer ?? null;
  } catch {
    return null;
  }
}

export type TimeUpdateListener = (sec: number) => void;

export interface PlaybackOptions {
  uri: string;
  startSec?: number;
  trimStart?: number;
  duration?: number;
  speed?: number;
  masterVol?: number;
  loopOn?: boolean;
  loopA?: number;
  loopB?: number;
  /** Play through the engine's EQ (see setEq). */
  useEq?: boolean;
  onEnded?: () => void;
}

export interface MultiLayerPlaybackOptions {
  layers: StudioLayer[];
  fallbackUri?: string | null;
  startSec?: number;
  speed?: number;
  masterVol?: number;
  loopOn?: boolean;
  loopA?: number;
  loopB?: number;
  useEq?: boolean;
  onEnded?: () => void;
}

export interface PlayableClipSpec {
  layerId: string;
  clipId: string;
  uri: string;
  startSec: number;
  duration: number;
  trimStart: number;
  gain: number;
  stretchRate: number;
  fadeIn?: boolean;
  fadeOut?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  /** Unset for plain stereo. */
  channel?: Exclude<ChannelMode, 'stereo'>;
}

type Fades = Pick<PlayableClipSpec, 'duration' | 'fadeIn' | 'fadeOut' | 'fadeInSec' | 'fadeOutSec'>;

export const fadeSeconds = (duration: number, chosen?: number) =>
  chosen === undefined ? Math.min(0.6, duration * 0.4) : Math.max(0.01, Math.min(chosen, duration));

/** Fade level [0..1] at `at` seconds into a clip. A quarter sine: a fade-out over a fade-in keeps the power even. */
export function fadeLevel(clip: Fades, at: number): number {
  const level = Math.min(
    clip.fadeIn ? at / fadeSeconds(clip.duration, clip.fadeInSec) : 1,
    clip.fadeOut ? (clip.duration - at) / fadeSeconds(clip.duration, clip.fadeOutSec) : 1,
  );
  return Math.sin(Math.max(0, Math.min(1, level)) * Math.PI / 2);
}

/** Wire a clip's source to `out` with its gain, fades and channel mode. Used by playback and by export, so they match. */
export function connectClip(
  ctx: BaseAudioContext, source: AudioNode, clip: Fades & Pick<PlayableClipSpec, 'gain' | 'channel'>,
  out: AudioNode, { volume = 1, when = 0, at = 0, speed = 1 } = {},
): GainNode {
  let tail = source;
  if (clip.fadeIn || clip.fadeOut) {
    const fade = ctx.createGain();
    fade.gain.setValueAtTime(fadeLevel(clip, at), when);
    const points: number[] = [];
    for (let i = 0; i <= 16; i++) { // 16 straight pieces stay within 0.2% of the curve
      if (clip.fadeIn) points.push(fadeSeconds(clip.duration, clip.fadeInSec) * i / 16);
      if (clip.fadeOut) points.push(clip.duration - fadeSeconds(clip.duration, clip.fadeOutSec) * i / 16);
    }
    for (const point of points.sort((a, b) => a - b)) {
      if (point > at) fade.gain.linearRampToValueAtTime(fadeLevel(clip, point), when + (point - at) / speed);
    }
    source.connect(fade);
    tail = fade;
  }
  const gain = ctx.createGain();
  gain.gain.value = clip.gain * volume;
  tail.connect(gain);
  if (!clip.channel) {
    gain.connect(out);
    return gain;
  }
  gain.channelCount = 1;
  gain.channelCountMode = 'explicit'; // sums left and right
  if (clip.channel === 'mono') {
    gain.connect(out);
    return gain;
  }
  const pan = ctx.createStereoPanner();
  pan.pan.value = clip.channel === 'left' ? -1 : 1;
  gain.connect(pan).connect(out);
  return gain;
}

/** Start one synth note (phin bright plucked, guitar warm acoustic, piano) into `out`. Used by playback and by export, so they match. */
export function connectNote(
  ctx: BaseAudioContext, out: AudioNode, instrument: StudioInstrument, midi: number, start: number, length: number, volume = 1,
): OscillatorNode {
  const frequency = midiToHz(midi);
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  // The phin's band-pass keeps a quarter of the level; it starts louder to come out as loud as the others.
  let peak = 0.28;
  osc.frequency.setValueAtTime(frequency, start);
  if (instrument === 'guitar') {
    osc.type = 'sawtooth';
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3400, frequency * 5.2), start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, frequency * 1.6), start + length);
  } else if (instrument === 'phin') {
    osc.type = 'triangle';
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(Math.min(4200, frequency * 2.8), start);
    filter.Q.value = 1.4;
    peak = 1.1;
  } else {
    osc.type = 'sine';
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3000, start);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak * volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(0.12, length));
  osc.connect(filter).connect(gain).connect(out);
  osc.start(start);
  osc.stop(start + Math.max(0.14, length + 0.02));
  return osc;
}

/** Low shelf 200 Hz, mid peak 1.2 kHz, high shelf 4.2 kHz, chained into `out`. */
export function createEq(ctx: BaseAudioContext, out: AudioNode) {
  const [low, mid, high] = ([['lowshelf', 200], ['peaking', 1200], ['highshelf', 4200]] as const).map(([type, frequency]) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    return node;
  });
  low.connect(mid).connect(high).connect(out);
  return {
    input: low as AudioNode,
    set: (eq?: EqSettings) => {
      low.gain.value = eq?.low ?? 0;
      mid.gain.value = eq?.mid ?? 0;
      high.gain.value = eq?.high ?? 0;
    },
  };
}

/** Resolve audible clips from Studio layers, honoring Solo, Mute, Volume, Gain, StartSec, and StretchRate. */
export function resolvePlayableClips(layers: StudioLayer[]): PlayableClipSpec[] {
  const hasSolo = layers.some((l) => l.solo && !l.muted);
  const out: PlayableClipSpec[] = [];
  for (const layer of layers) {
    if (layer.muted) continue;
    if (hasSolo && !layer.solo) continue;
    const layerVol = clampMasterVolume(layer.volume);
    if (layerVol <= 0) continue;
    for (const clip of layer.clips) {
      if (clip.silenced || !clip.uri) continue;
      const clipGain = Math.max(0, Math.min(2, Number.isFinite(clip.gain) ? clip.gain : 1));
      const gain = clipGain * layerVol;
      if (gain <= 0) continue;
      const stretchRate = Number.isFinite(clip.stretchRate) && clip.stretchRate > 0 ? clip.stretchRate : 1;
      out.push({
        layerId: layer.id,
        clipId: clip.id,
        uri: clip.uri,
        startSec: Math.max(0, Number.isFinite(clip.startSec) ? clip.startSec : 0),
        duration: Math.max(0.05, Number.isFinite(clip.duration) ? clip.duration : 0.05),
        trimStart: Math.max(0, Number.isFinite(clip.trimStart) ? clip.trimStart : 0),
        gain,
        stretchRate,
        fadeIn: clip.fadeIn || undefined,
        fadeOut: clip.fadeOut || undefined,
        fadeInSec: clip.fadeInSec,
        fadeOutSec: clip.fadeOutSec,
        channel: layer.channelMode === 'mono' || layer.channelMode === 'left' || layer.channelMode === 'right'
          ? layer.channelMode : undefined,
      });
    }
  }
  return out;
}

type WebAudioContext = AudioContext;

function getWebAudioContext(): WebAudioContext | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

/** Extract normalized [0..1] waveform peaks from a PCM Float32Array. */
export function extractPeaksFromSamples(samples: Float32Array, bins = 96): number[] {
  if (!samples.length || bins <= 0) return [];
  const step = Math.max(1, Math.floor(samples.length / bins));
  const out: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < bins; i++) {
    const start = i * step;
    const end = Math.min(samples.length, start + step);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(samples[j]);
      if (a > peak) peak = a;
    }
    if (peak > maxPeak) maxPeak = peak;
    out.push(peak);
  }
  return out.map((v) => Math.min(1, Math.max(0.05, Number((v / maxPeak).toFixed(3)))));
}

/** Deterministic fallback peaks when audio decoding is unavailable (e.g. native remote stream). */
export function syntheticPeaks(seed: string, bins = 64): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const out: number[] = [];
  for (let i = 0; i < bins; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const norm = ((h >>> 0) % 1000) / 1000;
    const env = Math.sin((i / Math.max(1, bins - 1)) * Math.PI);
    out.push(Number(Math.max(0.12, Math.min(1, 0.25 + norm * 0.65 * (0.4 + 0.6 * env))).toFixed(3)));
  }
  return out;
}

/** Decoded audio is about 21 MB a minute (stereo); past this the least recently used files are dropped. */
const MAX_DECODED_BYTES = 200 * 1024 * 1024;

class V13AudioEngine {
  private webCtx: WebAudioContext | null = null;
  private nativePlayer: AudioPlayer | null = null;
  private nativeMultiPlayers: { player: AudioPlayer; clip: PlayableClipSpec; started: boolean }[] = [];
  private nativeStartedAt = 0;
  private playbackRequest = 0;
  private activeWebSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;
  private activeMultiSources: { src: AudioBufferSourceNode; gainNode: GainNode; baseGain: number; stretchRate: number }[] = [];
  private activeLayersOpts: MultiLayerPlaybackOptions | null = null;
  /** least recently used first; `bytes` is 0 until decoded */
  private cachedBuffers = new Map<string, { buffer: Promise<AudioBuffer>; bytes: number }>();
  /** notes booked ahead of time by the score's synth */
  private bookedNotes = new Set<{ osc: OscillatorNode; at: number }>();
  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<TimeUpdateListener>();

  private activePlaybackOpts: PlaybackOptions | null = null;
  private playing = false;
  private currentSec = 0;
  private startedAtCtxSec = 0;
  private startOffsetSec = 0;
  private durationSec = 0;
  private speed = 1;
  private masterVol = 0.82;
  private eq?: EqSettings;
  private eqBus: ReturnType<typeof createEq> | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private loopOn = false;
  private loopA = 0;
  private loopB = 8;
  private onEndedCb?: () => void;

  constructor() {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const unlock = () => {
      const ctx = this.webCtx ??= getWebAudioContext();
      const cleanup = () => {
        document.removeEventListener('touchend', unlock, true);
        document.removeEventListener('click', unlock, true);
      };
      if (!ctx || ctx.state === 'running') cleanup();
      else void ctx.resume().then(cleanup, () => {});
    };
    document.addEventListener('touchend', unlock, true);
    document.addEventListener('click', unlock, true);
  }

  private ensureWebCtx(): WebAudioContext | null {
    if (Platform.OS !== 'web') return null;
    if (!this.webCtx) this.webCtx = getWebAudioContext();
    if (this.webCtx && this.webCtx.state === 'suspended') {
      void this.webCtx.resume().catch(() => {});
    }
    return this.webCtx;
  }

  onTimeUpdate(listener: TimeUpdateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitTime(sec: number) {
    this.currentSec = Math.max(0, sec);
    for (const fn of this.listeners) fn(this.currentSec);
  }

  getMasterVolume(): number {
    return this.masterVol;
  }

  setMasterVolume(val: number): number {
    this.masterVol = clampMasterVolume(val);
    if (this.activeGain) {
      this.activeGain.gain.value = this.masterVol;
    }
    for (const item of this.activeMultiSources) {
      item.gainNode.gain.value = item.baseGain * this.masterVol;
    }
    if (this.nativePlayer) {
      this.nativePlayer.volume = this.masterVol;
    }
    for (const { player, clip } of this.nativeMultiPlayers) {
      player.volume = Math.min(1, clip.gain * fadeLevel(clip, this.currentSec - clip.startSec) * this.masterVol);
    }
    return this.masterVol;
  }

  getSpeed(): number {
    return this.speed;
  }

  setSpeed(rate: number): number {
    const next = clampPlaybackRate(rate);
    if (this.playing && Platform.OS === 'web' && this.webCtx && (this.activeWebSource || this.activeMultiSources.length > 0)) {
      const nowSec = this.computeWebCurrentSec();
      this.startOffsetSec = nowSec;
      this.startedAtCtxSec = this.webCtx.currentTime;
      if (this.activeWebSource) {
        this.activeWebSource.playbackRate.value = next;
      }
      for (const item of this.activeMultiSources) {
        item.src.playbackRate.value = clampPlaybackRate(next * item.stretchRate);
      }
    }
    if (this.playing && this.nativeMultiPlayers.length) {
      this.startOffsetSec = this.computeNativeTimelineSec();
      this.nativeStartedAt = Date.now();
    }
    this.speed = next;
    if (this.nativePlayer) {
      this.nativePlayer.setPlaybackRate(next);
    }
    for (const { player, clip } of this.nativeMultiPlayers) {
      player.setPlaybackRate(clampPlaybackRate(next * clip.stretchRate));
    }
    return this.speed;
  }

  /** EQ for playback started with `useEq`; heard at once while playing. Web only. */
  setEq(eq?: EqSettings): void {
    this.eq = eq;
    this.eqBus?.set(eq);
  }

  private output(ctx: WebAudioContext, useEq?: boolean): AudioNode {
    if (!useEq) return ctx.destination;
    if (!this.eqBus) {
      this.eqBus = createEq(ctx, ctx.destination);
      this.eqBus.set(this.eq);
    }
    return this.eqBus.input;
  }

  setLoop(on: boolean, a: number, b: number): void {
    this.loopOn = Boolean(on);
    this.loopA = Math.max(0, Number.isFinite(a) ? a : 0);
    this.loopB = Math.max(this.loopA + 0.25, Number.isFinite(b) ? b : this.loopA + 4);
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getCurrentTime(): number {
    return this.currentSec;
  }

  getDuration(): number {
    return this.durationSec;
  }

  /** Compute source-buffer span without dividing by playbackRate. */
  static computeBufferSpan(clipDur: number, offsetSec: number, stretchRate = 1): number {
    return Math.max(0.05, (clipDur - offsetSec) * (Number.isFinite(stretchRate) && stretchRate > 0 ? stretchRate : 1));
  }

  private computeWebCurrentSec(): number {
    if (!this.webCtx || !this.playing) return this.currentSec;
    const elapsed = (this.webCtx.currentTime - this.startedAtCtxSec) * this.speed;
    return Math.max(0, this.startOffsetSec + elapsed);
  }

  private computeNativeTimelineSec(): number {
    return this.startOffsetSec + (Date.now() - this.nativeStartedAt) / 1000 * this.speed;
  }

  private updateNativeClips(sec: number): void {
    for (const entry of this.nativeMultiPlayers) {
      const { player, clip, started } = entry;
      if (clip.fadeIn || clip.fadeOut) player.volume = Math.min(1, clip.gain * fadeLevel(clip, sec - clip.startSec) * this.masterVol);
      if (sec >= clip.startSec + clip.duration || player.currentTime >= clip.trimStart + clip.duration * clip.stretchRate) {
        if (started) player.pause();
        entry.started = false;
      } else if (!started && sec >= clip.startSec) {
        player.play();
        entry.started = true;
      }
    }
  }

  private stopTick() {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  }

  private startTick() {
    this.stopTick();
    this.tickHandle = setInterval(() => {
      if (!this.playing) return;
      let sec = this.currentSec;
      if (Platform.OS === 'web') {
        sec = this.computeWebCurrentSec();
      } else if (this.nativePlayer) {
        const trimStart = this.activePlaybackOpts?.trimStart ?? 0;
        sec = Math.max(0, this.nativePlayer.currentTime - trimStart);
        const available = this.nativePlayer.duration - trimStart;
        if (available > 0) this.durationSec = Math.min(this.activePlaybackOpts?.duration ?? available, available);
      } else if (this.nativeMultiPlayers.length > 0) {
        sec = this.computeNativeTimelineSec();
      }

      if (this.loopOn && this.loopB > this.loopA && sec >= this.loopB) {
        void this.seek(this.loopA);
        return;
      }
      if (this.durationSec > 0 && sec >= this.durationSec) {
        this.stop();
        this.onEndedCb?.();
        return;
      }
      this.updateNativeClips(sec);
      this.emitTime(sec);
    }, 33);
  }

  /** One download and decode per file, shared by callers that ask while it is still running. */
  private fetchAndDecodeWebBuffer(uri: string, ctx: WebAudioContext): Promise<AudioBuffer> {
    const cached = this.cachedBuffers.get(uri);
    if (cached) {
      this.cachedBuffers.delete(uri);
      this.cachedBuffers.set(uri, cached); // now the most recent
      return cached.buffer;
    }
    const entry = { buffer: this.decodeWebBuffer(uri, ctx), bytes: 0 };
    this.cachedBuffers.set(uri, entry);
    entry.buffer.then((buf) => {
      entry.bytes = buf.length * buf.numberOfChannels * 4;
      this.dropOldBuffers(uri);
    }, () => {
      if (this.cachedBuffers.get(uri) === entry) this.cachedBuffers.delete(uri);
    });
    return entry.buffer;
  }

  private dropOldBuffers(keep: string) {
    // What is playing stays: a seek or loop starts it again from the cache.
    const playing = new Set(this.activeLayersOpts ? resolvePlayableClips(this.activeLayersOpts.layers).map((clip) => clip.uri) : []);
    if (this.activePlaybackOpts) playing.add(this.activePlaybackOpts.uri);
    let total = 0;
    for (const { bytes } of this.cachedBuffers.values()) total += bytes;
    for (const [uri, { bytes }] of this.cachedBuffers) {
      if (total <= MAX_DECODED_BYTES) return;
      if (!bytes || uri === keep || playing.has(uri)) continue;
      this.cachedBuffers.delete(uri);
      total -= bytes;
    }
  }

  private async decodeWebBuffer(uri: string, ctx: WebAudioContext): Promise<AudioBuffer> {
    const isHttp = /^https?:\/\//i.test(uri);
    const base = getApiBase();
    const isApiUrl = isHttp && ((Boolean(base) && uri.startsWith(base)) || /\/api\//.test(uri));
    const init: RequestInit | undefined = isApiUrl
      ? { credentials: 'include', headers: getV13AuthHeaders() }
      : isHttp
        ? { credentials: 'include' }
        : undefined;

    const res = await fetch(uri, init);
    if (!res.ok) {
      throw new Error(`Audio fetch failed (${res.status})`);
    }
    const ab = await res.arrayBuffer();
    return ctx.decodeAudioData(ab);
  }

  /** `range` (seconds into the file) limits the peaks to the part a clip plays. */
  async decodePeaks(uri: string, bins = 96, range?: { start: number; end: number }): Promise<{ peaks: number[]; duration: number }> {
    if (Platform.OS === 'web') {
      const ctx = this.ensureWebCtx();
      if (ctx) {
        try {
          const buf = await this.fetchAndDecodeWebBuffer(uri, ctx);
          const samples = buf.getChannelData(0);
          const at = (sec: number) => Math.max(0, Math.min(samples.length, Math.round(sec * buf.sampleRate)));
          return {
            peaks: extractPeaksFromSamples(range ? samples.subarray(at(range.start), at(range.end)) : samples, bins),
            duration: buf.duration,
          };
        } catch {
          /* fall through to deterministic synthetic peaks */
        }
      }
    }
    return { peaks: syntheticPeaks(uri, bins), duration: 0 };
  }

  async play(opts: PlaybackOptions): Promise<void> {
    this.stop();
    const request = this.playbackRequest;
    this.activePlaybackOpts = opts;
    this.speed = clampPlaybackRate(opts.speed ?? this.speed);
    this.masterVol = clampMasterVolume(opts.masterVol ?? this.masterVol);
    if (opts.loopOn !== undefined) {
      this.setLoop(opts.loopOn, opts.loopA ?? this.loopA, opts.loopB ?? this.loopB);
    }
    this.onEndedCb = opts.onEnded;
    const trimStart = opts.trimStart ?? 0;
    const startAt = Math.max(0, opts.startSec ?? 0);

    if (Platform.OS === 'web') {
      const ctx = this.ensureWebCtx();
      if (!ctx) { opts.onEnded?.(); return; }
      const buf = await this.fetchAndDecodeWebBuffer(opts.uri, ctx);
      if (request !== this.playbackRequest) return;
      this.durationSec = Math.min(opts.duration ?? Infinity, buf.duration - trimStart);
      if (this.durationSec <= 0) { opts.onEnded?.(); return; }
      const position = Math.min(startAt, Math.max(0, this.durationSec - 0.05));
      const offset = trimStart + position;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = this.speed;

      const gain = ctx.createGain();
      gain.gain.value = this.masterVol;
      src.connect(gain);
      gain.connect(this.output(ctx, opts.useEq));

      const bufferSpan = this.durationSec - position;
      src.start(ctx.currentTime, offset, bufferSpan);

      this.activeWebSource = src;
      this.activeGain = gain;
      this.startedAtCtxSec = ctx.currentTime;
      this.startOffsetSec = position;
      this.playing = true;
      this.emitTime(position);
      this.startTick();
      return;
    }

    // Native Android / iOS via expo-audio
    const createPlayer = loadCreateAudioPlayer();
    if (!createPlayer) { opts.onEnded?.(); return; }
    const player = createPlayer({ uri: opts.uri });
    player.volume = this.masterVol;
    player.setPlaybackRate(this.speed);
    this.nativePlayer = player;
    const position = Math.min(startAt, Math.max(0, (opts.duration ?? Infinity) - 0.05));
    try {
      if (trimStart + position > 0) await player.seekTo(trimStart + position, 0, 0);
    } catch (error) {
      if (request !== this.playbackRequest) return;
      this.stop();
      throw error;
    }
    if (request !== this.playbackRequest) return;
    player.addListener('playbackStatusUpdate', ({ didJustFinish, error }) => {
      if (request !== this.playbackRequest || (!didJustFinish && !error)) return;
      this.stop();
      opts.onEnded?.();
    });
    player.play();
    this.durationSec = opts.duration ?? Math.max(0, player.duration - trimStart);
    this.playing = true;
    this.emitTime(position);
    this.startTick();
  }

  async playLayers(opts: MultiLayerPlaybackOptions): Promise<void> {
    const clips = resolvePlayableClips(opts.layers);
    if (clips.length === 0) {
      if (opts.fallbackUri) {
        return this.play({
          uri: opts.fallbackUri,
          startSec: opts.startSec,
          speed: opts.speed,
          masterVol: opts.masterVol,
          loopOn: opts.loopOn,
          loopA: opts.loopA,
          loopB: opts.loopB,
          useEq: opts.useEq,
          onEnded: opts.onEnded,
        });
      }
      this.stop();
      opts.onEnded?.();
      return;
    }

    const [clip] = clips;
    if (clips.length === 1 && clip.startSec === 0 && clip.stretchRate === 1 && clip.gain === 1
      && !clip.fadeIn && !clip.fadeOut && !clip.channel) {
      return this.play({ ...opts, uri: clip.uri, trimStart: clip.trimStart, duration: clip.duration });
    }

    this.stop();
    const request = this.playbackRequest;
    this.activeLayersOpts = opts;
    this.speed = clampPlaybackRate(opts.speed ?? this.speed);
    this.masterVol = clampMasterVolume(opts.masterVol ?? this.masterVol);
    if (opts.loopOn !== undefined) {
      this.setLoop(opts.loopOn, opts.loopA ?? this.loopA, opts.loopB ?? this.loopB);
    }
    this.onEndedCb = opts.onEnded;
    const startAt = Math.max(0, opts.startSec ?? 0);

    if (Platform.OS === 'web') {
      const ctx = this.ensureWebCtx();
      if (!ctx) return;

      const uniqueUris = Array.from(new Set(clips.map((c) => c.uri)));
      const decodedMap = new Map<string, AudioBuffer>();
      await Promise.all(
        uniqueUris.map(async (uri) => {
          try {
            const buf = await this.fetchAndDecodeWebBuffer(uri, ctx);
            decodedMap.set(uri, buf);
          } catch {
            /* skip unreadable clip so remaining layers still play */
          }
        }),
      );
      if (request !== this.playbackRequest) return;

      let totalDuration = 0;
      for (const clip of clips) {
        const buf = decodedMap.get(clip.uri);
        if (!buf) continue;
        const availableDur = Math.min(clip.duration * clip.stretchRate, Math.max(0, buf.duration - clip.trimStart));
        if (availableDur <= 0) continue;
        const endSec = clip.startSec + availableDur / clip.stretchRate;
        if (endSec > totalDuration) totalDuration = endSec;
      }

      if (totalDuration <= 0 || startAt >= totalDuration) {
        this.stop();
        opts.onEnded?.();
        return;
      }

      this.durationSec = totalDuration;
      for (const clip of clips) {
        const buf = decodedMap.get(clip.uri);
        if (!buf) continue;
        const availableDur = Math.min(clip.duration * clip.stretchRate, Math.max(0, buf.duration - clip.trimStart));
        if (availableDur <= 0) continue;
        const clipEnd = clip.startSec + availableDur / clip.stretchRate;
        if (clipEnd <= startAt) continue;

        const when = clip.startSec > startAt ? ctx.currentTime + (clip.startSec - startAt) / this.speed : ctx.currentTime;
        const offsetTimeline = Math.max(0, startAt - clip.startSec);
        const bufferOffset = clip.trimStart + offsetTimeline * clip.stretchRate;
        const bufferSpan = clip.trimStart + availableDur - bufferOffset;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = clampPlaybackRate(this.speed * clip.stretchRate);
        const gainNode = connectClip(ctx, src, clip, this.output(ctx, opts.useEq), {
          volume: this.masterVol, when, at: offsetTimeline, speed: this.speed,
        });
        src.start(when, bufferOffset, bufferSpan);

        this.activeMultiSources.push({ src, gainNode, baseGain: clip.gain, stretchRate: clip.stretchRate });
      }

      this.startedAtCtxSec = ctx.currentTime;
      this.startOffsetSec = startAt;
      this.playing = true;
      this.emitTime(startAt);
      this.startTick();
      return;
    }

    // Native Android / iOS multi-layer playback via expo-audio
    const createPlayer = loadCreateAudioPlayer();
    if (!createPlayer) return;
    const remaining = clips.filter((clip) => startAt < clip.startSec + clip.duration);
    if (!remaining.length) { opts.onEnded?.(); return; }
    try {
      await Promise.all(remaining.map(async (clip) => {
        const player = createPlayer({ uri: clip.uri });
        this.nativeMultiPlayers.push({ player, clip, started: false });
        player.volume = Math.min(1, clip.gain * this.masterVol);
        player.setPlaybackRate(clampPlaybackRate(this.speed * clip.stretchRate));
        const offset = clip.trimStart + Math.max(0, startAt - clip.startSec) * clip.stretchRate;
        if (offset > 0) await player.seekTo(offset, 0, 0);
      }));
    } catch (error) {
      if (request !== this.playbackRequest) return;
      this.stop();
      throw error;
    }
    if (request !== this.playbackRequest) return;
    this.durationSec = Math.max(...remaining.map((clip) => clip.startSec + clip.duration));
    this.startOffsetSec = startAt;
    this.nativeStartedAt = Date.now();
    this.updateNativeClips(startAt);
    this.playing = true;
    this.emitTime(startAt);
    this.startTick();
  }

  async seek(sec: number): Promise<void> {
    const clamped = Math.max(0, this.durationSec > 0 ? Math.min(sec, this.durationSec) : sec);
    this.emitTime(clamped);
    if (!this.playing) return;
    if (this.activeLayersOpts) {
      const prevOpts = this.activeLayersOpts;
      await this.playLayers({
        ...prevOpts,
        startSec: clamped,
        speed: this.speed,
        masterVol: this.masterVol,
        loopOn: this.loopOn,
        loopA: this.loopA,
        loopB: this.loopB,
        onEnded: this.onEndedCb,
      });
      return;
    }
    const playback = this.activePlaybackOpts;
    if (!playback) return;
    if (Platform.OS === 'web') {
      await this.play({
        ...playback,
        startSec: clamped,
        speed: this.speed,
        masterVol: this.masterVol,
        loopOn: this.loopOn,
        loopA: this.loopA,
        loopB: this.loopB,
        onEnded: this.onEndedCb,
      });
    } else if (this.nativePlayer) {
      await this.nativePlayer.seekTo((playback.trimStart ?? 0) + clamped, 0, 0);
    }
  }

  stop(): void {
    this.playbackRequest += 1;
    this.playing = false;
    this.activePlaybackOpts = null;
    this.activeLayersOpts = null;
    this.stopTick();
    if (this.activeWebSource) {
      try {
        this.activeWebSource.stop();
        this.activeWebSource.disconnect();
      } catch {
        /* already stopped */
      }
      this.activeWebSource = null;
    }
    if (this.activeGain) {
      try {
        this.activeGain.disconnect();
      } catch {
        /* ignore */
      }
      this.activeGain = null;
    }
    for (const item of this.activeMultiSources) {
      try {
        item.src.stop();
        item.src.disconnect();
        item.gainNode.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.activeMultiSources = [];
    if (this.nativePlayer) {
      try {
        this.nativePlayer.pause();
        this.nativePlayer.remove();
      } catch {
        /* ignore */
      }
      this.nativePlayer = null;
    }
    for (const { player } of this.nativeMultiPlayers) {
      try {
        player.pause();
        player.remove();
      } catch {
        /* ignore */
      }
    }
    this.nativeMultiPlayers = [];
  }

  /** Silence notes booked with a delay that have not started yet. */
  cancelBookedNotes(): void {
    const now = this.webCtx?.currentTime ?? 0;
    for (const { osc, at } of this.bookedNotes) if (at > now) osc.stop();
    this.bookedNotes.clear();
  }

  /**
   * Audition a single MIDI note (Phin bright plucked / Guitar warm acoustic / Piano). `delaySec` books it on
   * the audio clock, which keeps time even when the page is busy.
   */
  playNote(midi: number, instrument: StudioInstrument = 'phin', durationSec = 0.45, delaySec = 0): void {
    if (this.masterVol <= 0) return;
    const ctx = this.ensureWebCtx();
    if (!ctx) return; // Native note preview falls back cleanly without throwing

    const now = ctx.currentTime + Math.max(0, delaySec);
    if (!this.limiter) {
      // Notes meet here, so a chord on top of the tune does not clip.
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -3;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.1;
      this.limiter.connect(ctx.destination);
    }
    const osc = connectNote(ctx, this.limiter, instrument, midi, now, durationSec, this.masterVol);
    if (delaySec > 0) {
      const note = { osc, at: now };
      this.bookedNotes.add(note);
      osc.onended = () => this.bookedNotes.delete(note);
    }
  }
}

export const v13AudioEngine = new V13AudioEngine();
export { V13AudioEngine };
