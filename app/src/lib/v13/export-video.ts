import { phraseNotes } from '@/components/v13/score/phrases';
import { buildScoreItems, pitchName, type ScoreEntry } from '@/components/v13/score/score-model';
import { loudnessGain, renderProjectAudio } from '@/lib/v13/export-wav';
import { formatThaiOctave, resolveTuning, type BridgeSheet } from '@/lib/v13/score-bridge';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { AudioSourceMode, StudioProject } from '@/types/v13';

export type VideoLength = '30' | '60' | 'loop' | 'all';
type Range = { from: number; to: number };

const W = 1080;
const H = 1920;
const FPS = 30;
const PLAYHEAD_X = 320;
const LANE_TOP = 900;
const LANE_H = 420;
const PILL = 64;

/** The first recording format this browser has; MP4 first because phones and social apps open it. */
export function videoFormat(): { mime: string; extension: 'mp4' | 'webm' } | null {
  if (typeof MediaRecorder === 'undefined' || typeof OfflineAudioContext === 'undefined' || typeof document === 'undefined'
    || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E028,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find((type) => MediaRecorder.isTypeSupported(type));
  return mime ? { mime, extension: mime.startsWith('video/mp4') ? 'mp4' : 'webm' } : null;
}

/** Firefox leaves the length in a .webm header at zero, so players show none: write the real one over it. */
export function setWebmLength(bytes: Uint8Array<ArrayBuffer>, ms: number) {
  const at = bytes.subarray(0, 1024).findIndex((byte, i) => byte === 0x44 && bytes[i + 1] === 0x89 && bytes[i + 2] === 0x88); // Duration, 8 bytes
  if (at >= 0) new DataView(bytes.buffer).setFloat64(at + 3, ms);
}

export function videoRange(length: VideoLength, total: number, loop: { loopOn: boolean; loopA: number; loopB: number }): Range {
  if (length === 'loop' && loop.loopOn && loop.loopA < total) return { from: loop.loopA, to: Math.min(total, loop.loopB) };
  return { from: 0, to: length === '30' || length === '60' ? Math.min(total, Number(length)) : total };
}

/** What the Score screen plays: that one recording from its trimmed start, or the notes when there is none. */
export function scoreAudioProject(project: StudioProject, source: AudioSourceMode): StudioProject {
  const clips = project.layers.flatMap((layer) => layer.clips);
  const original = project.sourceAudioUri ?? project.layers[0]?.clips[0]?.uri ?? null;
  const uri = source === 'synth' ? null : source === 'separated' ? project.separatedAudioUri ?? original : original;
  const clip = uri ? clips.find((c) => c.uri === uri) : undefined;
  return {
    ...project,
    eq: undefined, // the Score page plays without the Studio EQ
    sourceAudioUri: clip ? null : uri,
    layers: clip ? [{
      ...project.layers[0], muted: false, solo: false, volume: 1, channelMode: 'stereo',
      clips: [{ ...clip, startSec: 0, gain: 1, silenced: false, fadeIn: false, fadeOut: false, duration: clip.duration * (clip.stretchRate || 1), stretchRate: 1 }],
    }] : [],
  };
}

/** Tight rhythms get a faster lane so neighbouring fret numbers do not cover each other. */
export function laneSpeed(notes: readonly { startMs: number }[]) {
  const steps = notes.slice(1).map((n, i) => n.startMs - notes[i].startMs).filter((ms) => ms >= 30).sort((a, b) => a - b);
  const usual = (steps[steps.length >> 2] ?? 500) / 1000;
  return Math.max(220, Math.min(560, (PILL + 12) / usual));
}

type Scene = {
  notes: ScoreEntry[]; strings: string[]; speed: number; title: string; composer: string;
  bpm: number; bars: number; barLabel: (bar: number) => string; offsetSec: number; range: Range;
};

function drawFrame(ctx: CanvasRenderingContext2D, scene: Scene, sec: number) {
  const { notes, strings, speed, range } = scene;
  const now = sec + scene.offsetSec;
  const text = (value: string, x: number, y: number, size: number, color: string, font: string = F.bold, align: CanvasTextAlign = 'center', maxWidth?: number) => {
    ctx.font = `${size}px "${font}"`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, maxWidth);
  };
  const gap = LANE_H / Math.max(1, strings.length - 1);
  const stringY = (string: number) => LANE_TOP + (string - 1) * gap;

  ctx.globalAlpha = 1;
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);
  text(scene.title, W / 2, 270, 60, T.text, F.bold, 'center', W - 120);
  const bar = Math.min(scene.bars, Math.max(0, Math.floor(now / (240 / scene.bpm))) + 1);
  text([scene.composer, `${scene.bpm} BPM`, scene.barLabel(bar)].filter(Boolean).join('  ·  '), W / 2, 340, 34, T.text2, F.regular, 'center', W - 120);

  const current = notes.findLast(({ startMs }) => startMs / 1000 <= now);
  if (current?.note) {
    ctx.globalAlpha = now <= current.endMs / 1000 + 0.05 ? 1 : 0.35;
    text(formatThaiOctave(current.note.syllable, current.note.octave), W / 2, 690, 250, T.accent);
    ctx.globalAlpha = 1;
  }

  strings.forEach((_, i) => {
    ctx.fillStyle = '#606b80';
    ctx.fillRect(0, stringY(i + 1) - 1.5, W, 3);
  });
  ctx.fillStyle = T.accent;
  ctx.fillRect(PLAYHEAD_X - 2, LANE_TOP - 70, 4, LANE_H + 220);

  for (const { note, item, startMs, endMs } of notes) {
    if (!note || item.type !== 'note') continue;
    const x = PLAYHEAD_X + (startMs / 1000 - now) * speed;
    const width = Math.max(PILL, ((endMs - startMs) / 1000) * speed - 10);
    if (x > W || x + width < 0) continue;
    const on = startMs / 1000 <= now && now < endMs / 1000;
    ctx.globalAlpha = now >= endMs / 1000 ? 0.35 : 1;
    text(formatThaiOctave(note.syllable, note.octave), x + PILL / 2, LANE_TOP + LANE_H + 125, 46, on ? T.accent : T.text);
    if (note.string == null || note.fret == null) continue;
    const y = stringY(note.string);
    ctx.beginPath();
    ctx.roundRect(x, y - PILL / 2, width, PILL, 18);
    ctx.fillStyle = on ? T.accent : '#212634';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = on ? T.accentHover : '#606b80';
    ctx.stroke();
    text(String(note.fret), x + PILL / 2, y + 14, 40, on ? T.accentInk : T.text);
    const mark = [item.tag?.toUpperCase(), item.slide && 'S', item.tremolo && 'T'].filter(Boolean).join(' ');
    if (mark) text(mark, x + PILL / 2, y - PILL / 2 - 10, 26, T.accent);
  }
  ctx.globalAlpha = 1;

  // String names sit on their own strip so passing notes never cover them.
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, LANE_TOP - 70, 116, LANE_H + 220);
  strings.forEach((name, i) => text(name, 58, stringY(i + 1) + 12, 34, T.text2, F.semibold));

  ctx.fillStyle = '#212634';
  ctx.fillRect(90, 1580, W - 180, 8);
  ctx.fillStyle = T.accent;
  ctx.fillRect(90, 1580, (W - 180) * Math.max(0, Math.min(1, (sec - range.from) / (range.to - range.from))), 8);
}

/**
 * Record the score as a vertical video, in real time: a 30 s clip takes 30 s. Leaving the tab pauses the
 * recording instead of dropping frames. Resolves null when cancelled.
 * shortcut: real time only, move to WebCodecs plus an MP4 writer if long songs need to be faster.
 */
export async function exportProjectToVideo({ project, sheet, source, offsetMs, pickRange, barLabel, onProgress, signal }: {
  project: StudioProject; sheet: BridgeSheet; source: AudioSourceMode; offsetMs: number;
  pickRange: (total: number) => Range; barLabel: (bar: number) => string;
  onProgress: (share: number) => void; signal: AbortSignal;
}): Promise<{ bytes: Uint8Array<ArrayBuffer>; extension: string; mime: string } | null> {
  const format = videoFormat();
  if (!format) throw new Error('Video recording is not supported');
  const notes = phraseNotes(buildScoreItems(project.compositionItems, sheet));
  const audio = await renderProjectAudio(scoreAudioProject(project, source), sheet);
  const lastNote = notes.reduce((end, n) => Math.max(end, n.endMs / 1000), 0);
  const range = pickRange(Math.max(audio.duration, lastNote));
  const bpm = project.bpm > 0 ? project.bpm : 108;
  const scene: Scene = {
    notes, range, bpm, barLabel, offsetSec: offsetMs / 1000, speed: laneSpeed(notes),
    title: project.title, composer: project.composer, bars: Math.max(1, Math.ceil((lastNote * bpm) / 240 - 1e-6)),
    strings: Object.values(resolveTuning(project.instrument, project.tuning, project.capo).open).map(pitchName),
  };
  await Promise.all([F.regular, F.semibold, F.bold].map((font) => document.fonts.load(`40px "${font}"`, 'ดํ A1')));
  if (signal.aborted) return null;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas is not available');
  drawFrame(ctx, scene, range.from);
  const clock = new AudioContext();
  const output = clock.createMediaStreamDestination();
  const player = clock.createBufferSource();
  player.buffer = audio;
  const volume = clock.createGain();
  volume.gain.value = loudnessGain([audio.getChannelData(0), audio.getChannelData(1)], 'minus14'); // the level social apps expect
  player.connect(volume).connect(output);
  const stream = new MediaStream([...canvas.captureStream(FPS).getVideoTracks(), ...output.stream.getAudioTracks()]);
  const recorder = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 });
  const chunks: Blob[] = [];
  let frame = 0;
  let seconds = 0;
  const onHide = () => {
    if (document.hidden) { recorder.pause(); void clock.suspend(); } else { recorder.resume(); void clock.resume(); }
  };
  try {
    await clock.resume();
    await new Promise<void>((resolve, reject) => {
      const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => reject(new Error('Video recording failed'));
      signal.addEventListener('abort', stop, { once: true });
      document.addEventListener('visibilitychange', onHide);
      recorder.start(1000);
      const startAt = clock.currentTime + 0.1;
      recorder.onstop = () => { seconds = clock.currentTime - startAt + 0.1; resolve(); };
      if (range.from < audio.duration) player.start(startAt, range.from);
      const tick = () => {
        const sec = range.from + Math.max(0, clock.currentTime - startAt);
        if (sec >= range.to) { stop(); return; }
        drawFrame(ctx, scene, sec);
        onProgress((sec - range.from) / (range.to - range.from));
        frame = requestAnimationFrame(tick);
      };
      tick();
    });
  } finally {
    cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', onHide);
    stream.getTracks().forEach((track) => track.stop());
    void clock.close();
  }
  if (signal.aborted) return null;
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  if (format.extension === 'webm') setWebmLength(bytes, seconds * 1000);
  return { bytes, extension: format.extension, mime: format.mime.split(';')[0] };
}
