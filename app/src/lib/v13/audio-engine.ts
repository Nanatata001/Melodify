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
import { getV13AuthHeaders } from '@/lib/v13/backend-bridge';
import { clampMasterVolume, clampPlaybackRate } from '@/state/v13-store';
import type { StudioInstrument, StudioLayer } from '@/types/v13';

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
  speed?: number;
  masterVol?: number;
  loopOn?: boolean;
  loopA?: number;
  loopB?: number;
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

class V13AudioEngine {
  private webCtx: WebAudioContext | null = null;
  private nativePlayer: AudioPlayer | null = null;
  private nativeMultiPlayers: AudioPlayer[] = [];
  private activeWebSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;
  private activeMultiSources: { src: AudioBufferSourceNode; gainNode: GainNode; baseGain: number; stretchRate: number }[] = [];
  private activeLayersOpts: MultiLayerPlaybackOptions | null = null;
  private cachedBuffers = new Map<string, AudioBuffer>();
  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<TimeUpdateListener>();

  private currentUri: string | null = null;
  private playing = false;
  private currentSec = 0;
  private startedAtCtxSec = 0;
  private startOffsetSec = 0;
  private durationSec = 0;
  private speed = 1;
  private masterVol = 0.82;
  private pitchShiftSemitones = 0;
  private loopOn = false;
  private loopA = 0;
  private loopB = 8;
  private onEndedCb?: () => void;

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
    for (const p of this.nativeMultiPlayers) {
      p.volume = this.masterVol;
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
    this.speed = next;
    if (this.nativePlayer) {
      this.nativePlayer.setPlaybackRate(next);
    }
    for (const p of this.nativeMultiPlayers) {
      p.setPlaybackRate(next);
    }
    return this.speed;
  }

  setPitchShift(semitones: number): void {
    this.pitchShiftSemitones = Number.isFinite(semitones) ? semitones : 0;
    if (this.activeWebSource && 'detune' in this.activeWebSource) {
      this.activeWebSource.detune.value = this.pitchShiftSemitones * 100;
    }
    for (const item of this.activeMultiSources) {
      if ('detune' in item.src) {
        item.src.detune.value = this.pitchShiftSemitones * 100;
      }
    }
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
        sec = this.nativePlayer.currentTime ?? sec;
      } else if (this.nativeMultiPlayers.length > 0) {
        sec = this.nativeMultiPlayers[0].currentTime ?? sec;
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
      this.emitTime(sec);
    }, 33);
  }

  private async fetchAndDecodeWebBuffer(uri: string, ctx: WebAudioContext): Promise<AudioBuffer> {
    const cached = this.cachedBuffers.get(uri);
    if (cached) return cached;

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
    const buf = await ctx.decodeAudioData(ab);
    this.cachedBuffers.set(uri, buf);
    return buf;
  }

  async decodePeaks(uri: string, bins = 96): Promise<{ peaks: number[]; duration: number }> {
    if (Platform.OS === 'web') {
      const ctx = this.ensureWebCtx();
      if (ctx) {
        try {
          const buf = await this.fetchAndDecodeWebBuffer(uri, ctx);
          return {
            peaks: extractPeaksFromSamples(buf.getChannelData(0), bins),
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
    this.currentUri = opts.uri;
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
      const buf = await this.fetchAndDecodeWebBuffer(opts.uri, ctx);
      this.durationSec = buf.duration;
      const offset = Math.min(startAt, Math.max(0, buf.duration - 0.05));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = this.speed;
      if ('detune' in src) src.detune.value = this.pitchShiftSemitones * 100;

      const gain = ctx.createGain();
      gain.gain.value = this.masterVol;
      src.connect(gain);
      gain.connect(ctx.destination);

      const bufferSpan = V13AudioEngine.computeBufferSpan(buf.duration, offset, 1);
      src.start(ctx.currentTime, offset, bufferSpan);

      this.activeWebSource = src;
      this.activeGain = gain;
      this.startedAtCtxSec = ctx.currentTime;
      this.startOffsetSec = offset;
      this.playing = true;
      this.emitTime(offset);
      this.startTick();
      return;
    }

    // Native Android / iOS via expo-audio
    const createPlayer = loadCreateAudioPlayer();
    if (!createPlayer) return;
    const player = createPlayer({ uri: opts.uri });
    player.volume = this.masterVol;
    player.setPlaybackRate(this.speed);
    this.nativePlayer = player;
    if (startAt > 0) {
      await player.seekTo(startAt);
    }
    player.play();
    this.durationSec = player.duration ?? 0;
    this.playing = true;
    this.emitTime(startAt);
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
          onEnded: opts.onEnded,
        });
      }
      this.stop();
      opts.onEnded?.();
      return;
    }

    this.stop();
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

      let totalDuration = 0;
      for (const clip of clips) {
        const buf = decodedMap.get(clip.uri);
        if (!buf) continue;
        const availableDur = Math.min(clip.duration, Math.max(0.05, buf.duration - clip.trimStart));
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
        const availableDur = Math.min(clip.duration, Math.max(0.05, buf.duration - clip.trimStart));
        const clipEnd = clip.startSec + availableDur / clip.stretchRate;
        if (clipEnd <= startAt) continue;

        const when = clip.startSec > startAt ? ctx.currentTime + (clip.startSec - startAt) / this.speed : ctx.currentTime;
        const offsetTimeline = Math.max(0, startAt - clip.startSec);
        const bufferOffset = clip.trimStart + offsetTimeline * clip.stretchRate;
        if (bufferOffset >= buf.duration - 0.02) continue;

        const bufferSpan = V13AudioEngine.computeBufferSpan(Math.min(buf.duration, clip.trimStart + availableDur), bufferOffset, 1);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = clampPlaybackRate(this.speed * clip.stretchRate);
        if ('detune' in src) src.detune.value = this.pitchShiftSemitones * 100;

        const gainNode = ctx.createGain();
        gainNode.gain.value = clip.gain * this.masterVol;
        src.connect(gainNode);
        gainNode.connect(ctx.destination);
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
    let totalDuration = 0;
    for (const clip of clips) {
      const endSec = clip.startSec + clip.duration / clip.stretchRate;
      if (endSec > totalDuration) totalDuration = endSec;
      const player = createPlayer({ uri: clip.uri });
      player.volume = Math.min(1, clip.gain * this.masterVol);
      player.setPlaybackRate(clampPlaybackRate(this.speed * clip.stretchRate));
      if (startAt > clip.startSec) {
        await player.seekTo(clip.trimStart + (startAt - clip.startSec) * clip.stretchRate);
      }
      player.play();
      this.nativeMultiPlayers.push(player);
    }
    this.durationSec = totalDuration;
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
    if (!this.currentUri) return;
    if (Platform.OS === 'web') {
      await this.play({
        uri: this.currentUri,
        startSec: clamped,
        speed: this.speed,
        masterVol: this.masterVol,
        loopOn: this.loopOn,
        loopA: this.loopA,
        loopB: this.loopB,
        onEnded: this.onEndedCb,
      });
    } else if (this.nativePlayer) {
      await this.nativePlayer.seekTo(clamped);
    }
  }

  stop(): void {
    this.playing = false;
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
    for (const p of this.nativeMultiPlayers) {
      try {
        p.pause();
        p.remove();
      } catch {
        /* ignore */
      }
    }
    this.nativeMultiPlayers = [];
  }

  /** Audition a single MIDI note (Phin bright plucked / Guitar warm acoustic / Piano). */
  playNote(midi: number, instrument: StudioInstrument = 'phin', durationSec = 0.45): void {
    if (this.masterVol <= 0) return;
    const ctx = this.ensureWebCtx();
    if (!ctx) return; // Native note preview falls back cleanly without throwing

    const now = ctx.currentTime;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    if (instrument === 'guitar') {
      osc.type = 'sawtooth';
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.min(3400, freq * 5.2), now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.6), now + durationSec);
    } else if (instrument === 'phin') {
      osc.type = 'triangle';
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(Math.min(4200, freq * 2.8), now);
      filter.Q.value = 1.4;
    } else {
      osc.type = 'sine';
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3000, now);
    }

    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28 * this.masterVol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.12, durationSec));

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + Math.max(0.14, durationSec + 0.02));
  }
}

export const v13AudioEngine = new V13AudioEngine();
export { V13AudioEngine };
