/**
 * Melody Studio v1.3 — Web Audio synth engine.
 *
 * Strict TypeScript port of `js/audio-engine.js` from the v1.3 prototype:
 * - 3-band EQ (lowshelf / peaking / highshelf) + pitch shift.
 * - Synth voices: `phin`, `khaen`, `ranat`, `piano` (plus buffer playback).
 * - Multi-speed FF/REW transport (±2×, ±4×, ±6×, ±8×) and practice speed 0.5×–1.25×.
 * - On-demand 3D cassette reel / VU RAF loop: zero idle 60 fps CPU drain.
 * - Real PCM `.WAV` renderer and binary `.MID` exporter.
 *
 * All state is module-local; consumers import named functions (no `window.MelodyAudio`).
 */
import type { CompositionItem, RefVideo, StudioInstrument, StudioLayer } from "./types";
import { downloadBlob } from "./storage-db";

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export interface DecodedMedia {
  buffer: AudioBuffer;
  peaks: number[];
  duration: number;
}

/** UI hooks registered once by the app shell (transport ticks, VU meter, etc.). */
export interface UiCallbacks {
  /** Called every studio transport tick with the playhead in seconds. */
  onTick?: (sec: number) => void;
  /** Called when a transport reaches its end (non-loop) or is stopped by the caller. */
  onEnd?: () => void;
  /** Called with live VU energy (0…1) from the cassette animation loop. */
  onVu?: (energy: number) => void;
  /** Called whenever the transport changes between idle and moving. */
  onStateChange?: (playing: boolean) => void;
}

export interface StudioPlaybackOpts {
  layers: StudioLayer[];
  startSec?: number;
  totalSec?: number;
  bpm?: number;
  loop?: boolean;
  loopStartSec?: number;
  loopEndSec?: number;
  click?: boolean;
  instrument?: StudioInstrument;
  /** Practice/reference video kept in sync with the timeline (consumed by the UI). */
  refVideo?: RefVideo | null;
  onTick?: (sec: number) => void;
  onEnd?: () => void;
}

export interface ScrubOpts {
  startSec?: number;
  totalSec?: number;
  loop?: boolean;
  onTick?: (sec: number) => void;
  onEnd?: () => void;
}

export interface BufferFxOptions {
  /** Low-shelf gain in dB. */
  lowDb?: number;
  /** Peaking-mid gain in dB. */
  midDb?: number;
  /** High-shelf gain in dB. */
  highDb?: number;
  /** Output gain multiplier. */
  gain?: number;
}

/** Clip-level DSP effects applied to a decoded media buffer (Phase 3). */
export type AudioFxKind = "denoise" | "compress" | "reverse" | "reverb" | "normalize" | "silence";

export interface ClipFxResult {
  ok: boolean;
  peaks?: number[];
  duration?: number;
  newMediaId?: string;
  blob?: Blob;
}

export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 1.25;

/* ------------------------------------------------------------------ */
/* Module state                                                        */
/* ------------------------------------------------------------------ */

const mediaBuffers = new Map<string, DecodedMedia>();
const activeSources = new Set<AudioScheduledSourceNode>();
/** Base playback rate per source (pitch shift × clip stretch) so practice speed can be re-applied. */
const sourceBaseRates = new Map<AudioBufferSourceNode, number>();
/** Pitch-shift factor each source was scheduled with (for live pitch changes). */
const sourcePitchFactors = new Map<AudioBufferSourceNode, number>();
const scoreTimers: Array<ReturnType<typeof setTimeout>> = [];

const CHORD_MIDI: Record<string, number[]> = {
  Am: [57, 60, 64],
  C: [60, 64, 67],
  Dm: [62, 65, 69],
  Em: [64, 67, 71],
  F: [53, 57, 60],
  G: [55, 59, 62],
  Gm: [55, 58, 62],
  D: [62, 66, 69],
  E7: [52, 56, 59, 62],
  A7: [57, 61, 64, 67],
};

let ctx: AudioContext | null = null;
let lowFilter: BiquadFilterNode | null = null;
let midFilter: BiquadFilterNode | null = null;
let highFilter: BiquadFilterNode | null = null;
let masterGain: GainNode | null = null;
let analyser: AnalyserNode | null = null;
let analyserData = new Uint8Array(0);

/** 0 = idle, 1 = play, ±2/±4/±6/±8 = multi-speed FF/REW. */
let transportSpeed = 0;
let pitchShiftSemitones = 0;
/** Practice speed multiplier (0.5× … 1.25×). */
let playbackRate = 1;
let rafId: number | null = null;
let reelAngle = 0;
let vuEnergy = 0;
let lastFrameTs = 0;
let studioTickInterval: ReturnType<typeof setInterval> | null = null;
let soundEnabled = true;
let uiCallbacks: UiCallbacks = {};
let currentOpts: StudioPlaybackOpts | null = null;
let lastPlayheadSec = 0;

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { webkitAudioContext?: typeof AudioContext };
  return (window.AudioContext as typeof AudioContext | undefined) ?? w.webkitAudioContext ?? null;
}

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

function getOfflineCtor(): OfflineCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { webkitOfflineAudioContext?: OfflineCtor };
  return ((window.OfflineAudioContext as OfflineCtor | undefined) ?? w.webkitOfflineAudioContext ?? null);
}

/* ------------------------------------------------------------------ */
/* Context, EQ, master                                                 */
/* ------------------------------------------------------------------ */

export function ensureContext(): AudioContext | null {
  if (!ctx) {
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;

    ctx = new AudioCtx();

    lowFilter = ctx.createBiquadFilter();
    lowFilter.type = "lowshelf";
    lowFilter.frequency.value = 200;

    midFilter = ctx.createBiquadFilter();
    midFilter.type = "peaking";
    midFilter.frequency.value = 1200;
    midFilter.Q.value = 1.1;

    highFilter = ctx.createBiquadFilter();
    highFilter.type = "highshelf";
    highFilter.frequency.value = 4200;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.82;

    analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyserData = new Uint8Array(analyser.frequencyBinCount);

    lowFilter.connect(midFilter);
    midFilter.connect(highFilter);
    highFilter.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);
  }

  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

export function setUiCallbacks(callbacks: Partial<UiCallbacks> | null): void {
  uiCallbacks = callbacks ? { ...uiCallbacks, ...callbacks } : {};
}

export function setSoundEnabled(flag: boolean): void {
  soundEnabled = Boolean(flag);
  if (!soundEnabled) stopAllAudio();
}

export function setMasterVolume(val: number): void {
  const ac = ensureContext();
  if (ac && masterGain) {
    const parsed = Number(val);
    // `|| 0.8` would turn a deliberate mute (0) back into 80 % volume.
    const vol = Math.max(0, Math.min(1.2, Number.isFinite(parsed) ? parsed : 0.82));
    masterGain.gain.setTargetAtTime(vol, ac.currentTime, 0.02);
  }
}

export function setEq(lowDb: number, midDb: number, highDb: number): void {
  const ac = ensureContext();
  if (!ac) return;
  const t = ac.currentTime;
  lowFilter?.gain.setTargetAtTime(Number(lowDb) || 0, t, 0.02);
  midFilter?.gain.setTargetAtTime(Number(midDb) || 0, t, 0.02);
  highFilter?.gain.setTargetAtTime(Number(highDb) || 0, t, 0.02);
}

export function setPitchShift(semi: number): void {
  pitchShiftSemitones = Math.max(-12, Math.min(12, Number(semi) || 0));
  const pitchFactor = Math.pow(2, pitchShiftSemitones / 12);
  sourceBaseRates.forEach((base, src) => {
    const previousPitch = sourcePitchFactors.get(src) ?? 1;
    const clipRate = base / previousPitch;
    const next = clipRate * pitchFactor;
    try {
      src.playbackRate.value = next * playbackRate;
      sourceBaseRates.set(src, next);
      sourcePitchFactors.set(src, pitchFactor);
    } catch {
      /* source already stopped */
    }
  });
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi + pitchShiftSemitones - 69) / 12);
}

/* ------------------------------------------------------------------ */
/* Practice speed                                                      */
/* ------------------------------------------------------------------ */

function clampPlaybackRate(rate: number): number {
  const value = Number(rate);
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, value));
}

export function getPlaybackRate(): number {
  return playbackRate;
}

/**
 * Set the practice speed (0.5×–1.25×). Applies live to running buffer sources and
 * restarts studio playback at the current playhead so scheduling stays in sync.
 */
export function setPlaybackRate(rate: number): void {
  const next = clampPlaybackRate(rate);
  if (Math.abs(next - playbackRate) < 0.0001) return;
  playbackRate = next;

  sourceBaseRates.forEach((base, src) => {
    try {
      src.playbackRate.value = base * playbackRate;
    } catch {
      /* source already stopped */
    }
  });

  if (studioTickInterval !== null && currentOpts) {
    const totalSec = Math.max(12, Number(currentOpts.totalSec) || 24);
    const resumeAt = lastPlayheadSec >= totalSec - 0.05 ? 0 : lastPlayheadSec;
    startStudioPlayback({ ...currentOpts, startSec: resumeAt });
  }
}

/* ------------------------------------------------------------------ */
/* Voice scheduling                                                    */
/* ------------------------------------------------------------------ */

function registerSource(node: AudioScheduledSourceNode): void {
  activeSources.add(node);
  node.onended = () => {
    activeSources.delete(node);
    if (node instanceof AudioBufferSourceNode) {
      sourceBaseRates.delete(node);
      sourcePitchFactors.delete(node);
    }
  };
}

export function playNote(
  midi: number,
  durationSec?: number,
  instrument?: StudioInstrument,
  velocity?: number,
): void {
  if (!soundEnabled) return;
  const ac = ensureContext();
  if (!ac || !lowFilter) return;

  const now = ac.currentTime;
  const dur = Math.max(0.12, durationSec || 0.45);
  const freq = midiToFreq(midi);
  const vel = Math.max(0.05, Math.min(1, velocity || 0.52));
  const inst: StudioInstrument = instrument || "phin";

  const gain = ac.createGain();
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";

  const osc1 = ac.createOscillator();
  const osc2 = ac.createOscillator();

  if (inst === "phin") {
    osc1.type = "sawtooth";
    osc2.type = "triangle";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2, now);
    filter.frequency.setValueAtTime(Math.min(5400, freq * 7), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 1.6), now + dur);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vel * 0.55, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.16);
  } else if (inst === "khaen") {
    osc1.type = "sawtooth";
    osc2.type = "square";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 1.003, now);
    filter.frequency.setValueAtTime(1900, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vel * 0.28, now + 0.06);
    gain.gain.setValueAtTime(vel * 0.24, now + Math.max(0.08, dur - 0.06));
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.12);
  } else if (inst === "ranat") {
    osc1.type = "triangle";
    osc2.type = "sine";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 3, now);
    filter.frequency.setValueAtTime(3600, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vel * 0.6, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + Math.min(0.45, dur + 0.1));
  } else if (inst === "guitar") {
    // Plucked string: bright sawtooth attack that decays into a warm triangle.
    osc1.type = "sawtooth";
    osc2.type = "triangle";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2.001, now);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(6500, freq * 9), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 1.4), now + Math.min(0.9, dur + 0.2));
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vel * 0.52, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.35);
  } else {
    osc1.type = "triangle";
    osc2.type = "sine";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2, now);
    filter.frequency.setValueAtTime(3200, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + dur + 0.2);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vel * 0.48, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.25);
  }

  const subMix = ac.createGain();
  subMix.gain.value = inst === "phin" ? 0.28 : 0.22;

  osc1.connect(filter);
  osc2.connect(subMix);
  subMix.connect(filter);
  filter.connect(gain);
  gain.connect(lowFilter);

  registerSource(osc1);
  registerSource(osc2);
  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + dur + 0.3);
  osc2.stop(now + dur + 0.3);

  pulseAudioVisual(vel);
}

export function playChord(chordName: string, durationSec?: number, instrument?: StudioInstrument): void {
  const notes = CHORD_MIDI[chordName] ?? CHORD_MIDI.Am;
  notes.forEach((m, i) => {
    setTimeout(() => playNote(m, durationSec || 0.7, instrument || "phin", 0.34), i * 18);
  });
}

export function playClick(accent?: boolean): void {
  if (!soundEnabled) return;
  const ac = ensureContext();
  if (!ac || !masterGain) return;
  const now = ac.currentTime;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(accent ? 1180 : 820, now);
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(accent ? 0.24 : 0.13, now + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
  osc.connect(g);
  g.connect(masterGain);
  registerSource(osc);
  osc.start(now);
  osc.stop(now + 0.065);
}

/** Soft tactile mechanical cassette tick when scrubbing or switching songs. */
export function playTapeTick(freq?: number): void {
  if (!soundEnabled) return;
  const ac = ensureContext();
  if (!ac || !masterGain) return;
  const now = ac.currentTime;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq || 420, now);
  osc.frequency.exponentialRampToValueAtTime(140, now + 0.04);
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.11, now + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0008, now + 0.045);
  osc.connect(g);
  g.connect(masterGain);
  registerSource(osc);
  osc.start(now);
  osc.stop(now + 0.05);
}

/* ------------------------------------------------------------------ */
/* Media decoding                                                      */
/* ------------------------------------------------------------------ */

/** Decode raw audio bytes (WAV/MP3/etc., including backend-served WAVs) into an AudioBuffer. */
async function decodeAudioBytes(arrayBuf: ArrayBuffer): Promise<AudioBuffer | null> {
  // decodeAudioData detaches the buffer, so always hand it a private copy.
  const bytes = arrayBuf.slice(0);

  const ac = ensureContext();
  if (ac) {
    try {
      return await ac.decodeAudioData(bytes.slice(0));
    } catch {
      /* fall through to an offline decoder */
    }
  }

  const OfflineCtor = getOfflineCtor();
  if (OfflineCtor) {
    try {
      const off = new OfflineCtor(2, 1, 44100);
      return await off.decodeAudioData(bytes.slice(0));
    } catch {
      return null;
    }
  }
  return null;
}

export async function decodeMediaBlob(mediaId: string, blob: Blob): Promise<DecodedMedia | null> {
  if (!blob) return null;
  try {
    const audioBuf = await decodeAudioBytes(await blob.arrayBuffer());
    if (!audioBuf) return null;
    const peaks = extractPeaks(audioBuf, 56);
    const decoded: DecodedMedia = { buffer: audioBuf, peaks, duration: audioBuf.duration };
    mediaBuffers.set(mediaId, decoded);
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Register a decoded audio blob (e.g. a WAV returned by a backend job) and return
 * its real duration/waveform. Returns `null` when decoding fails.
 */
export async function registerDecodedAudioBlob(
  mediaId: string,
  blob: Blob,
): Promise<{ duration: number; peaks: number[] } | null> {
  const decoded = await decodeMediaBlob(mediaId, blob);
  if (!decoded) return null;
  return { duration: decoded.duration, peaks: decoded.peaks };
}

export function extractPeaks(audioBuf: AudioBuffer, count: number): number[] {
  const data = audioBuf.getChannelData(0);
  const buckets = Math.max(1, count);
  const step = Math.max(1, Math.floor(data.length / buckets));
  const peaks: number[] = [];

  for (let i = 0; i < buckets; i++) {
    let max = 0.08;
    const start = i * step;
    const end = Math.min(data.length, start + step);
    const stride = Math.max(1, Math.floor(step / 12));
    for (let j = start; j < end; j += stride) {
      const v = Math.abs(data[j]);
      if (v > max) max = v;
    }
    peaks.push(Math.min(1, Number(max.toFixed(2))));
  }
  return peaks;
}

export function getDecodedMedia(id: string): DecodedMedia | null {
  return mediaBuffers.get(id) ?? null;
}

/* ------------------------------------------------------------------ */
/* On-demand 3D cassette reels & VU loop (0 idle CPU when stopped)      */
/* ------------------------------------------------------------------ */

export function pulseAudioVisual(amount?: number): void {
  vuEnergy = Math.max(vuEnergy, Math.min(1, amount || 0.6));
  ensureAnimationLoop();
}

export function setTransportSpeed(speed: number): void {
  const wasMoving = transportSpeed !== 0;
  transportSpeed = speed;
  if (speed !== 0) ensureAnimationLoop();
  if (wasMoving !== (speed !== 0)) uiCallbacks.onStateChange?.(speed !== 0);
}

export function getTransportSpeed(): number {
  return transportSpeed;
}

export function isPlaying(): boolean {
  return transportSpeed !== 0 && studioTickInterval !== null;
}

export function isAnimationRunning(): boolean {
  return rafId !== null;
}

function ensureAnimationLoop(): void {
  if (rafId !== null) return;
  lastFrameTs = nowMs();
  rafId = requestAnimationFrame(animateCassetteLoop);
}

function animateCassetteLoop(ts: number): void {
  const dt = Math.min(0.1, (ts - lastFrameTs) / 1000);
  lastFrameTs = ts;

  if (analyser && analyserData.length > 0 && (transportSpeed !== 0 || vuEnergy > 0.02)) {
    analyser.getByteFrequencyData(analyserData);
    let sum = 0;
    for (let i = 0; i < analyserData.length; i++) sum += analyserData[i];
    const liveLevel = sum / (analyserData.length * 180);
    vuEnergy = Math.max(liveLevel, vuEnergy * Math.pow(0.06, dt));
  } else {
    vuEnergy = 0;
  }

  uiCallbacks.onVu?.(vuEnergy);

  if (typeof document !== "undefined" && transportSpeed !== 0) {
    // Visually reflects exact ×1, ×2, ×4, ×6, ×8 speed forward or reverse!
    const visualSpeed = Math.sign(transportSpeed) * Math.min(8, Math.abs(transportSpeed));
    reelAngle = (reelAngle + dt * 155 * visualSpeed) % 360;
    document.querySelectorAll<HTMLElement>(".cassette-reel").forEach((el) => {
      el.style.transform = `rotate(${reelAngle.toFixed(1)}deg)`;
    });
  }

  const bars = typeof document !== "undefined" ? document.querySelectorAll<HTMLElement>(".vu-bar") : null;

  if (bars && bars.length) {
    const scrubBoost = Math.abs(transportSpeed) > 1 ? 0.28 : 0;
    const lvl = Math.max(vuEnergy, scrubBoost);
    bars.forEach((bar, i) => {
      const factor = [0.75, 1.0, 0.85, 0.6][i % 4];
      bar.style.height = `${Math.max(3, Math.min(11, Math.round(3 + lvl * 10 * factor)))}px`;
    });
  }

  if (transportSpeed !== 0 || vuEnergy > 0.02) {
    rafId = requestAnimationFrame(animateCassetteLoop);
  } else {
    bars?.forEach((b) => {
      b.style.height = "3px";
    });
    rafId = null;
  }
}

/* ------------------------------------------------------------------ */
/* Timers / clean stop                                                 */
/* ------------------------------------------------------------------ */

function clearScoreTimers(): void {
  for (;;) {
    const tid = scoreTimers.pop();
    if (tid === undefined) break;
    clearTimeout(tid);
  }
}

export function stopScorePlayback(): void {
  clearScoreTimers();
  if (typeof document === "undefined") return;
  document.querySelectorAll(".playing").forEach((el) => el.classList.remove("playing"));
  const playhead = document.getElementById("scorePlayheadLine");
  if (playhead) playhead.style.display = "none";
  const btn = document.getElementById("btnPlayScore");
  if (btn) btn.classList.remove("btn-active");
}

export function playScoreSequence(
  items: CompositionItem[] | null | undefined,
  bpm: number,
  instrument?: StudioInstrument,
  onStep?: (idx: number, item: CompositionItem) => void,
  onComplete?: () => void,
  startIndex = 0,
): void {
  stopScorePlayback();
  if (!items || !items.length) {
    onComplete?.();
    return;
  }

  ensureContext();

  const rate = playbackRate;
  const beatMs = (60 / Math.max(40, Math.min(220, bpm || 105))) * 1000;
  let cursorMs = 0;

  const first = Math.max(0, Math.min(items.length - 1, Math.floor(startIndex) || 0));
  const time = (item: CompositionItem) => item as CompositionItem & { startMs?: number; endMs?: number };
  const timed = items.slice(first).every((item, i, arr) => {
    const { startMs, endMs } = time(item);
    return typeof startMs === "number" && Number.isFinite(startMs) &&
      typeof endMs === "number" && Number.isFinite(endMs) && endMs > startMs &&
      (i === 0 || startMs >= (time(arr[i - 1]).startMs as number));
  });
  const originMs = timed ? time(items[first]).startMs as number : 0;
  items.forEach((item, idx) => {
    if (idx < first) return;
    const durBeats = Number(item.dur) || 1;
    const durSec = (timed ? (time(item).endMs as number) - (time(item).startMs as number) : durBeats * beatMs) / 1000 / rate;
    const atMs = timed ? ((time(item).startMs as number) - originMs) / rate : cursorMs;
    const tid = setTimeout(() => {
      onStep?.(idx, item);
      if (item.type === "note" && typeof item.midi === "number") {
        playNote(item.midi, durSec * 0.92, instrument || "phin", 0.56);
      } else if (item.type === "chord" && item.chord) {
        playChord(item.chord, durSec * 1.15, instrument || "phin");
      }
    }, atMs);
    scoreTimers.push(tid);
    if (timed) cursorMs = Math.max(cursorMs, atMs + durSec * 1000);
    else cursorMs += (item.type === "chord" ? beatMs * 0.65 : durBeats * beatMs) / rate;
  });

  scoreTimers.push(
    setTimeout(() => {
      stopScorePlayback();
      onComplete?.();
    }, cursorMs + 180),
  );
}

/* ------------------------------------------------------------------ */
/* Studio playback + multi-speed scrub (±2×, ±4×, ±6×, ±8×)            */
/* ------------------------------------------------------------------ */

export function stopStudioPlayback(): void {
  if (studioTickInterval !== null) {
    clearInterval(studioTickInterval);
    studioTickInterval = null;
  }
  clearScoreTimers();
  setTransportSpeed(0);
  activeSources.forEach((src) => {
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
  });
  activeSources.clear();
  sourceBaseRates.clear();
  sourcePitchFactors.clear();
}

export function stopAllAudio(): void {
  stopScorePlayback();
  stopStudioPlayback();
}

export function getActiveRefVideo(): RefVideo | null {
  return currentOpts?.refVideo ?? null;
}

export function startScrubTransport(speedMultiplier: number, opts: ScrubOpts = {}): void {
  stopStudioPlayback();
  const mult = Number(speedMultiplier) || 2; // e.g., -2, -4, -6, -8, +2, +4, +6, +8
  let cur = Math.max(0, Number(opts.startSec) || 0);
  const totalSec = Math.max(12, Number(opts.totalSec) || 24);
  const loop = Boolean(opts.loop);
  const onTick = opts.onTick ?? uiCallbacks.onTick;
  const onEnd = opts.onEnd ?? uiCallbacks.onEnd;

  setTransportSpeed(mult);
  playTapeTick(mult > 0 ? 520 + Math.abs(mult) * 28 : 340 - Math.abs(mult) * 16);
  lastPlayheadSec = cur;

  let lastTs = nowMs();
  studioTickInterval = setInterval(() => {
    const nowTs = nowMs();
    const dt = (nowTs - lastTs) / 1000;
    lastTs = nowTs;
    cur += dt * mult;
    lastPlayheadSec = cur;

    if (cur <= 0) {
      cur = loop ? totalSec : 0;
      if (!loop) {
        stopStudioPlayback();
        onTick?.(0);
        onEnd?.();
        return;
      }
    } else if (cur >= totalSec) {
      cur = loop ? 0 : totalSec;
      if (!loop) {
        stopStudioPlayback();
        onTick?.(totalSec);
        onEnd?.();
        return;
      }
    }
    onTick?.(cur);
  }, 40);
}

/** Alias kept for callers that use the brief's `startScrubbing` name. */
export const startScrubbing = startScrubTransport;

export function startStudioPlayback(opts: StudioPlaybackOpts): void {
  stopStudioPlayback();

  const ac = ensureContext();
  if (!ac) return;

  const layers = opts.layers ?? [];
  const startSec = Math.max(0, Number(opts.startSec) || 0);
  const totalSec = Math.max(12, Number(opts.totalSec) || 24);
  const bpm = Math.max(40, Math.min(220, Number(opts.bpm) || 105));
  const loop = Boolean(opts.loop);
  const click = Boolean(opts.click);
  const inst: StudioInstrument = opts.instrument || "phin";
  const rate = playbackRate;

  currentOpts = { ...opts };
  lastPlayheadSec = startSec;

  const onTick = opts.onTick ?? uiCallbacks.onTick;
  const onEnd = opts.onEnd ?? uiCallbacks.onEnd;

  const hasSolo = layers.some((l) => l.solo);
  const now = ac.currentTime;
  const pitchFactor = Math.pow(2, pitchShiftSemitones / 12);

  layers.forEach((layer) => {
    if (layer.muted) return;
    if (hasSolo && !layer.solo) return;

    const vol = typeof layer.volume === "number" ? layer.volume : 0.85;
    // Sort clips chronologically and strictly cut playback at next clip boundary (zero same-layer overlap).
    const sortedClips = [...(layer.clips ?? [])]
      .filter((c) => !c.silenced)
      .sort((a, b) => (Number(a.startSec) || 0) - (Number(b.startSec) || 0));

    sortedClips.forEach((clip, cIdx) => {
      const clipStart = Number(clip.startSec) || 0;
      let clipDur = Math.max(0.2, Number(clip.duration) || 3);
      const nextClip = sortedClips[cIdx + 1];
      if (nextClip && Number(nextClip.startSec) > clipStart) {
        clipDur = Math.min(clipDur, Math.max(0.05, Number(nextClip.startSec) - clipStart));
      }
      const clipEnd = clipStart + clipDur;
      if (clipEnd <= startSec) return;

      const offset = Math.max(0, startSec - clipStart);
      const delay = Math.max(0, clipStart - startSec) / rate;
      const playDur = (clipDur - offset) / rate;

      const decoded = clip.mediaId ? mediaBuffers.get(clip.mediaId) : null;
      if (decoded && decoded.buffer) {
        const src = ac.createBufferSource();
        src.buffer = decoded.buffer;
        const baseRate = pitchFactor * (clip.stretchRate || 1);
        src.playbackRate.value = baseRate * rate;
        sourceBaseRates.set(src, baseRate);
        sourcePitchFactors.set(src, pitchFactor);

        const g = ac.createGain();
        const clipGain = vol * (clip.gain || 1);
        g.gain.setValueAtTime(clip.fadeIn ? 0.01 : clipGain, now + delay);
        if (clip.fadeIn) {
          g.gain.linearRampToValueAtTime(clipGain, now + delay + Math.min(0.6, playDur * 0.4));
        }
        if (clip.fadeOut) {
          const foStart = now + delay + Math.max(0.05, playDur - 0.6);
          g.gain.setValueAtTime(clipGain, foStart);
          g.gain.linearRampToValueAtTime(0.001, now + delay + playDur);
        }

        if (layer.channelMode === "left" || layer.channelMode === "right") {
          const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
          if (pan) {
            pan.pan.value = layer.channelMode === "left" ? -1 : 1;
            src.connect(g);
            g.connect(pan);
            pan.connect(lowFilter!);
          } else {
            src.connect(g);
            g.connect(lowFilter!);
          }
        } else {
          if (layer.channelMode === "mono") src.channelCount = 1;
          src.connect(g);
          g.connect(lowFilter!);
        }

        registerSource(src);
        try {
          const bufferDuration = decoded.buffer.duration;
          const offsetIntoBuffer = Math.min(bufferDuration - 0.05, (clip.trimStart || 0) + offset);
          // `start(when, offset, duration)` measures duration in source-buffer
          // seconds, not wall-clock seconds — do not divide by playbackRate.
          const bufferSpan = Math.max(0.05, (clipDur - offset) * (clip.stretchRate || 1));
          src.start(now + delay, Math.max(0, offsetIntoBuffer), bufferSpan);
        } catch {
          /* source out of range — skip */
        }
      } else if (clip.synthNotes && clip.synthNotes.length) {
        const seq = clip.reversed ? [...clip.synthNotes].reverse() : clip.synthNotes;
        const stepSec = Math.max(0.18, clipDur / seq.length);
        seq.forEach((midi, idx) => {
          const noteTime = clipStart + idx * stepSec;
          if (noteTime < startSec || noteTime >= clipEnd) return;
          const ms = Math.round(((noteTime - startSec) * 1000) / rate);
          scoreTimers.push(
            setTimeout(() => {
              if (transportSpeed === 1) playNote(midi, stepSec * 0.9, layer.instrument || inst, vol * 0.45);
            }, ms),
          );
        });
      }
    });
  });

  setTransportSpeed(1);
  const startedAt = nowMs();
  let lastBeat = Math.floor((startSec * bpm) / 60);

  const hasABLoop =
    loop &&
    typeof opts.loopStartSec === "number" &&
    typeof opts.loopEndSec === "number" &&
    opts.loopEndSec > opts.loopStartSec + 0.1;
  const loopEnd = hasABLoop ? Math.min(totalSec, opts.loopEndSec!) : totalSec;
  const loopStart = hasABLoop ? Math.max(0, opts.loopStartSec!) : 0;

  studioTickInterval = setInterval(() => {
    const elapsed = ((nowMs() - startedAt) / 1000) * rate;
    const cur = startSec + elapsed;
    lastPlayheadSec = cur;

    if (click) {
      const beat = Math.floor((cur * bpm) / 60);
      if (beat > lastBeat) {
        lastBeat = beat;
        playClick(beat % 4 === 0);
      }
    }

    if (cur >= loopEnd) {
      if (loop) {
        startStudioPlayback({ ...opts, startSec: loopStart });
      } else {
        stopStudioPlayback();
        onTick?.(0);
        onEnd?.();
      }
      return;
    }
    onTick?.(cur);
  }, 50);
}

/**
 * Bake a synth-only clip (`clip.synthNotes`) into a real PCM AudioBuffer and register it
 * under `mediaId`, so real OfflineAudioContext FX (`denoise`, `compress`, `reverb`, etc.)
 * can run on starter/synth clips too.
 */
export async function renderSynthClipToMedia(
  mediaId: string,
  notes: readonly number[],
  durationSec: number,
  instrument: StudioInstrument = "phin",
): Promise<{ blob: Blob; peaks: number[]; duration: number } | null> {
  const OfflineCtor = getOfflineCtor();
  if (!OfflineCtor || !notes.length) return null;

  const sampleRate = 44100;
  const dur = Math.max(0.6, Math.min(45, Number(durationSec) || 4));
  const off = new OfflineCtor(2, Math.ceil(dur * sampleRate), sampleRate);
  const stepSec = Math.max(0.18, dur / notes.length);

  notes.forEach((midi, idx) => {
    const t0 = idx * stepSec;
    if (t0 >= dur) return;
    const noteDur = Math.min(stepSec * 0.9, dur - t0);
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const osc = off.createOscillator();
    const g = off.createGain();
    osc.type = instrument === "phin" || instrument === "khaen" ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.32, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + Math.max(0.06, noteDur));
    osc.connect(g);
    g.connect(off.destination);
    osc.start(t0);
    osc.stop(t0 + Math.max(0.08, noteDur + 0.02));
  });

  const rendered = await off.startRendering();
  const peaks = extractPeaks(rendered, 48);
  const blob = audioBufferToWavBlob(rendered);
  mediaBuffers.set(mediaId, { buffer: rendered, peaks, duration: rendered.duration });
  return { blob, peaks, duration: rendered.duration };
}

/* ------------------------------------------------------------------ */
/* Offline DSP hook (Phase 3)                                          */
/* ------------------------------------------------------------------ */

/**
 * Render an AudioBuffer through the same 3-band EQ curve used by the live chain.
 * Exposed as the offline-DSP hook for Phase 3 (normalize, fades, reverb, etc.).
 */
export async function applyRealBufferFx(buffer: AudioBuffer, opts: BufferFxOptions = {}): Promise<AudioBuffer> {
  const OfflineCtor = getOfflineCtor();
  if (!OfflineCtor) return buffer;

  const channels = Math.max(1, buffer.numberOfChannels);
  const off = new OfflineCtor(channels, Math.max(1, buffer.length), buffer.sampleRate);

  const src = off.createBufferSource();
  src.buffer = buffer;

  const low = off.createBiquadFilter();
  low.type = "lowshelf";
  low.frequency.value = 200;
  low.gain.value = opts.lowDb ?? 0;

  const mid = off.createBiquadFilter();
  mid.type = "peaking";
  mid.frequency.value = 1200;
  mid.Q.value = 1.1;
  mid.gain.value = opts.midDb ?? 0;

  const high = off.createBiquadFilter();
  high.type = "highshelf";
  high.frequency.value = 4200;
  high.gain.value = opts.highDb ?? 0;

  const out = off.createGain();
  out.gain.value = opts.gain ?? 1;

  src.connect(low);
  low.connect(mid);
  mid.connect(high);
  high.connect(out);
  out.connect(off.destination);
  src.start(0);

  return off.startRendering();
}

/* ------------------------------------------------------------------ */
/* Clip-level FX — real OfflineAudioContext / AudioBuffer DSP          */
/* ------------------------------------------------------------------ */

/** Allocate a writable AudioBuffer with the same format as `buffer`. */
function createWritableBuffer(buffer: AudioBuffer): AudioBuffer {
  const channels = Math.max(1, buffer.numberOfChannels);
  const length = Math.max(1, buffer.length);
  const OfflineCtor = getOfflineCtor();
  if (OfflineCtor) {
    const off = new OfflineCtor(channels, length, buffer.sampleRate);
    return off.createBuffer(channels, length, buffer.sampleRate);
  }
  const AudioBufferCtor =
    typeof window !== "undefined"
      ? (window as Window & { AudioBuffer?: typeof AudioBuffer }).AudioBuffer
      : undefined;
  if (AudioBufferCtor) {
    return new AudioBufferCtor({ numberOfChannels: channels, length, sampleRate: buffer.sampleRate });
  }
  throw new Error("AudioBuffer creation is not supported");
}

/** Shared offline render scaffold for the filter/compressor/reverb FX. */
async function renderBufferOffline(
  buffer: AudioBuffer,
  build: (off: OfflineAudioContext, src: AudioBufferSourceNode, out: AudioNode) => void,
): Promise<AudioBuffer> {
  const OfflineCtor = getOfflineCtor();
  if (!OfflineCtor) return buffer;
  const off = new OfflineCtor(
    Math.max(1, buffer.numberOfChannels),
    Math.max(1, buffer.length),
    buffer.sampleRate,
  );
  const src = off.createBufferSource();
  src.buffer = buffer;
  build(off, src, off.destination);
  src.start(0);
  return off.startRendering();
}

function reverseBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = createWritableBuffer(buffer);
  for (let c = 0; c < out.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    const n = Math.min(src.length, dst.length);
    for (let i = 0; i < n; i++) dst[i] = src[n - 1 - i];
  }
  return out;
}

function normalizeBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = createWritableBuffer(buffer);
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  const gain = peak > 1e-6 ? 0.95 / peak : 1;
  for (let c = 0; c < out.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    const n = Math.min(src.length, dst.length);
    for (let i = 0; i < n; i++) dst[i] = src[i] * gain;
  }
  return out;
}

/** Highpass at 90 Hz kills rumble; gentle lowpass at 8.5 kHz trims hiss. */
async function denoiseBuffer(buffer: AudioBuffer): Promise<AudioBuffer> {
  return renderBufferOffline(buffer, (off, src, out) => {
    const hp = off.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 90;

    const lp = off.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 8500;
    lp.Q.value = 0.707;

    src.connect(hp);
    hp.connect(lp);
    lp.connect(out);
  });
}

async function compressBuffer(buffer: AudioBuffer): Promise<AudioBuffer> {
  return renderBufferOffline(buffer, (off, src, out) => {
    const comp = off.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;

    src.connect(comp);
    comp.connect(out);
  });
}

/** Short exponentially-decaying stereo IR: 25 % wet / 80 % dry, ~0.6 s tail. */
async function reverbBuffer(buffer: AudioBuffer): Promise<AudioBuffer> {
  return renderBufferOffline(buffer, (off, src, out) => {
    const tailSec = 0.6;
    const irLength = Math.max(1, Math.floor(buffer.sampleRate * tailSec));
    const ir = off.createBuffer(2, irLength, buffer.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = ir.getChannelData(c);
      for (let i = 0; i < irLength; i++) {
        const decay = Math.pow(1 - i / irLength, 2.5);
        data[i] = (Math.random() * 2 - 1) * decay;
      }
    }

    const conv = off.createConvolver();
    conv.normalize = true;
    conv.buffer = ir;

    const dry = off.createGain();
    dry.gain.value = 0.8;
    const wet = off.createGain();
    wet.gain.value = 0.25;

    src.connect(dry);
    dry.connect(out);
    src.connect(conv);
    conv.connect(wet);
    wet.connect(out);
  });
}

/**
 * Apply a real DSP effect to a registered clip buffer, register the result under
 * a fresh mediaId and return a downloadable WAV blob plus 48-bar waveform peaks.
 * Synth-only / unregistered clips return `{ ok: false }` without throwing.
 */
export async function applyRealClipFx(mediaId: string, fx: AudioFxKind): Promise<ClipFxResult> {
  const decoded = mediaBuffers.get(mediaId);
  if (!decoded || !decoded.buffer) return { ok: false };

  // Muting is tracked on the clip by studio-timeline, not baked into the PCM.
  if (fx === "silence") return { ok: true };

  let processed: AudioBuffer | null = null;
  try {
    switch (fx) {
      case "reverse":
        processed = reverseBuffer(decoded.buffer);
        break;
      case "normalize":
        processed = normalizeBuffer(decoded.buffer);
        break;
      case "denoise":
        processed = await denoiseBuffer(decoded.buffer);
        break;
      case "compress":
        processed = await compressBuffer(decoded.buffer);
        break;
      case "reverb":
        processed = await reverbBuffer(decoded.buffer);
        break;
      default:
        return { ok: false };
    }
  } catch {
    return { ok: false };
  }
  if (!processed) return { ok: false };

  const newMediaId = `${mediaId}_${fx}_${Date.now().toString(36)}`;
  const peaks = extractPeaks(processed, 48);
  const duration = processed.duration;
  const blob = audioBufferToWavBlob(processed);
  mediaBuffers.set(newMediaId, { buffer: processed, peaks, duration });
  return { ok: true, newMediaId, blob, peaks, duration };
}

/* ------------------------------------------------------------------ */
/* Real PCM .WAV & binary .MID exporters                               */
/* ------------------------------------------------------------------ */

export async function exportRealWav(
  layers: StudioLayer[] | null | undefined,
  compositionItems: CompositionItem[] | null | undefined,
  bpm: number,
  filename?: string,
  loudnessGain?: number,
): Promise<Blob> {
  const sampleRate = 44100;
  const beatSec = 60 / Math.max(40, Math.min(220, bpm || 105));
  let totalSec = 0;

  (layers ?? []).forEach((l) => {
    if (l.muted) return;
    (l.clips ?? []).forEach((c) => {
      totalSec = Math.max(totalSec, (c.startSec || 0) + (c.duration || 2));
    });
  });

  const noteItems = (compositionItems ?? []).filter((i) => i.type === "note" || i.type === "rest");
  const scoreDur = noteItems.reduce((acc, n) => acc + (n.dur || 1) * beatSec, 0);
  totalSec = Math.max(2, Math.min(60, Math.max(totalSec, scoreDur + 0.5)));

  const OfflineCtor = getOfflineCtor();
  if (!OfflineCtor) throw new Error("OfflineAudioContext is not supported");

  const off = new OfflineCtor(2, Math.ceil(totalSec * sampleRate), sampleRate);
  const out = off.createGain();
  out.gain.value = loudnessGain || 0.85;
  out.connect(off.destination);

  let scheduledAny = false;

  (layers ?? []).forEach((l) => {
    if (l.muted) return;
    (l.clips ?? []).forEach((clip) => {
      if (clip.silenced) return;
      const dec = clip.mediaId ? mediaBuffers.get(clip.mediaId) : null;
      if (dec && dec.buffer) {
        const src = off.createBufferSource();
        src.buffer = dec.buffer;
        const g = off.createGain();
        g.gain.value = (l.volume || 0.85) * (clip.gain || 1);
        src.connect(g);
        g.connect(out);
        src.start(clip.startSec || 0, clip.trimStart || 0, clip.duration || dec.buffer.duration);
        scheduledAny = true;
      }
    });
  });

  if (noteItems.length || !scheduledAny) {
    const fallbackNotes: CompositionItem[] = [
      { id: "export-fallback-1", type: "note", midi: 69, dur: 1 },
      { id: "export-fallback-2", type: "note", midi: 72, dur: 1 },
    ];
    const renderNotes = noteItems.length ? noteItems : fallbackNotes;
    let cursor = 0.05;
    renderNotes.forEach((n) => {
      const d = (n.dur || 1) * beatSec;
      if (n.type === "note" && typeof n.midi === "number") {
        const osc = off.createOscillator();
        const g = off.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(midiToFreq(n.midi), cursor);
        g.gain.setValueAtTime(0.001, cursor);
        g.gain.linearRampToValueAtTime(0.32, cursor + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, cursor + d);
        osc.connect(g);
        g.connect(out);
        osc.start(cursor);
        osc.stop(cursor + d + 0.05);
      }
      cursor += d;
    });
  }

  const rendered = await off.startRendering();
  const wavBlob = audioBufferToWavBlob(rendered);
  const name = filename || `melody-export-${Date.now()}`;
  downloadBlob(wavBlob, name.endsWith(".wav") ? name : `${name}.wav`);
  return wavBlob;
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numCh = buffer.numberOfChannels;
  const len = buffer.length * numCh * 2;
  const ab = new ArrayBuffer(44 + len);
  const v = new DataView(ab);

  const writeStr = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  v.setUint32(4, 36 + len, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, buffer.sampleRate, true);
  v.setUint32(28, buffer.sampleRate * numCh * 2, true);
  v.setUint16(32, numCh * 2, true);
  v.setUint16(34, 16, true);
  writeStr(36, "data");
  v.setUint32(40, len, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));

  let pos = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      pos += 2;
    }
  }

  return new Blob([ab], { type: "audio/wav" });
}

export function writeVarLen(val: number): number[] {
  let buffer = val & 0x7f;
  const out: number[] = [];
  while ((val >>= 7) > 0) {
    buffer <<= 8;
    buffer |= 0x80;
    buffer += val & 0x7f;
  }
  for (;;) {
    out.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return out;
}

export function exportRealMidi(
  compositionItems: CompositionItem[] | null | undefined,
  bpm: number,
  filename?: string,
  beatTimesMs?: number[],
): Blob {
  const ppq = 480;
  const tempoUs = Math.round(60000000 / Math.max(40, Math.min(220, bpm || 105)));
  const track: number[] = [
    0x00,
    0xff,
    0x51,
    0x03,
    (tempoUs >> 16) & 0xff,
    (tempoUs >> 8) & 0xff,
    tempoUs & 0xff,
    0x00,
    0xc0,
    24,
  ];

  const notes = (compositionItems ?? []).filter((i) => i.type === "note" || i.type === "rest");
  const sourceGrid = beatTimesMs && beatTimesMs.length >= 2 && beatTimesMs.every((t, i) =>
    Number.isFinite(t) && (i === 0 || t > beatTimesMs[i - 1])) ? beatTimesMs : null;
  const grid = sourceGrid ? [...sourceGrid] : null;
  if (grid && grid[0] > 0) {
    const step = grid[1] - grid[0], count = Math.ceil(grid[0] / step);
    if (count <= 512) grid.unshift(...Array.from({ length: count }, (_, i) => grid[0] - (count - i) * step));
    else grid.length = 0;
  }
  const timedNotes = notes.filter((item) => item.type === "note");
  const canUseGrid = grid && grid.length >= 2 && timedNotes.length > 0 && timedNotes.every((item) =>
    "startMs" in item && "endMs" in item && typeof item.startMs === "number" && Number.isFinite(item.startMs) &&
    typeof item.endMs === "number" && Number.isFinite(item.endMs) && item.endMs > item.startMs);
  if (canUseGrid && grid) {
    const toTick = (ms: number): number => {
      let lo = 0, hi = grid.length - 1;
      while (lo + 1 < hi) { const mid = Math.floor((lo + hi) / 2); if (grid[mid] <= ms) lo = mid; else hi = mid; }
      if (ms >= grid[grid.length - 1]) lo = grid.length - 2;
      return Math.max(0, Math.round((lo + (ms - grid[lo]) / (grid[lo + 1] - grid[lo])) * ppq));
    };
    const events: { tick: number; order: number; bytes: number[] }[] = [];
    grid.forEach((time, i) => {
      if (i + 1 >= grid.length) return;
      const us = Math.max(1, Math.min(0xffffff, Math.round((grid[i + 1] - time) * 1000)));
      events.push({ tick: i * ppq, order: 0, bytes: [0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
    });
    timedNotes.forEach((item) => {
      if (item.type !== "note") return;
      const midi = Math.max(24, Math.min(108, Number(item.midi) || 69));
      const start = toTick(item.startMs!), end = Math.max(start + 1, toTick(item.endMs!));
      events.push({ tick: start, order: 2, bytes: [0x90, midi, 96] }, { tick: end, order: 1, bytes: [0x80, midi, 0] });
    });
    // Replace the global tempo with the first beat's tempo, and interleave note/tempo events.
    track.splice(0, track.length, 0x00, 0xc0, 24);
    let previousTick = 0;
    events.sort((a, b) => a.tick - b.tick || a.order - b.order).forEach((event) => {
      track.push(...writeVarLen(event.tick - previousTick), ...event.bytes);
      previousTick = event.tick;
    });
  } else {
  let pendingRestTicks = 0;

  notes.forEach((item) => {
    const ticks = Math.max(120, Math.round((Number(item.dur) || 1) * ppq));
    if (item.type === "rest") {
      pendingRestTicks += ticks;
      return;
    }
    const midi = Math.max(24, Math.min(108, Number(item.midi) || 69));
    track.push(...writeVarLen(pendingRestTicks), 0x90, midi, 96);
    track.push(...writeVarLen(ticks), 0x80, midi, 0);
    pendingRestTicks = 0;
  });
  }

  track.push(0x00, 0xff, 0x2f, 0x00);

  const len = track.length;
  const header = [
    0x4d,
    0x54,
    0x68,
    0x64,
    0x00,
    0x00,
    0x00,
    0x06,
    0x00,
    0x00,
    0x00,
    0x01,
    (ppq >> 8) & 0xff,
    ppq & 0xff,
    0x4d,
    0x54,
    0x72,
    0x6b,
    (len >> 24) & 0xff,
    (len >> 16) & 0xff,
    (len >> 8) & 0xff,
    len & 0xff,
  ];

  const blob = new Blob([new Uint8Array([...header, ...track])], { type: "audio/midi" });
  const name = filename || `melody-export-${Date.now()}`;
  downloadBlob(blob, name.endsWith(".mid") ? name : `${name}.mid`);
  return blob;
}
