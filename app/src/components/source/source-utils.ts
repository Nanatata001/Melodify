import { createAudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

/** No fixed 30 s window (owner rule): any length up to this cap, in seconds, or the server's own if it is lower. */
export const MAX_SEL = 600;
export const MIN_SEL = 2;
/** Biggest file the server accepts (HTTP 413 above this). */
export const MAX_FILE_BYTES = 300 * 1024 * 1024;

/** Rough processing estimate on the home PC: ~1.5 s per second of audio, never under 40 s. */
export const estimateSec = (sec: number) => Math.max(40, sec * 1.5);

/** Keep a selection inside the clip, between MIN_SEL and `max` long. `which` = the edge being dragged. */
export function clampSel(a: number, b: number, dur: number, which?: 'a' | 'b', max = MAX_SEL): [number, number] {
  const min = Math.min(MIN_SEL, dur);
  a = Math.max(0, Math.min(a, dur));
  b = Math.max(0, Math.min(b, dur));
  if (b - a > max) { if (which === 'a') a = b - max; else b = a + max; }
  if (b - a < min) { if (which === 'a') a = b - min; else b = a + min; }
  return [Math.max(0, a), Math.min(dur, b)];
}

export const defaultSel = (dur: number, max = MAX_SEL): [number, number] => [0, Math.min(dur, max)];

export const stripExt = (name: string) => name.replace(/\.[A-Za-z0-9]{1,5}$/, '');

export { hasPicture, isVideoFile, readVideoAspect } from '@/lib/media-kind';

export function recordingName(lang: string, name: string): string {
  try {
    return `${name} ${new Date().toLocaleDateString(lang, { day: 'numeric', month: 'short' })}`;
  } catch {
    return name;
  }
}

/** Web. A recording made in a browser may not say how long it is (Infinity); then decoding it tells. */
function readWebDuration(uri: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const done = (sec: number) => {
      clearTimeout(timer);
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      if (sec > 0) resolve(sec);
      else reject(new Error('Unreadable audio'));
    };
    const timer = setTimeout(() => done(0), 8000);
    audio.onloadedmetadata = () => {
      if (audio.duration !== Infinity) { done(audio.duration); return; }
      clearTimeout(timer);
      void fetch(uri).then((r) => r.arrayBuffer()).then((data) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(data))
        .then((buffer) => done(buffer.duration), () => done(0));
    };
    audio.onerror = () => done(0);
    audio.preload = 'metadata';
    audio.src = uri;
  });
}

/** Length of a local audio/video file in seconds. Rejects when the file cannot be read. */
export function readDuration(uri: string): Promise<number> {
  if (Platform.OS === 'web') return readWebDuration(uri);
  return new Promise((resolve, reject) => {
    const player = createAudioPlayer({ uri });
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sub: { remove: () => void } | undefined;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      sub?.remove();
      try { player.release(); } catch { /* already released */ }
      fn();
    };
    sub = player.addListener('playbackStatusUpdate', (s) => {
      if (s.isLoaded && s.duration > 0) finish(() => resolve(s.duration));
    });
    timer = setTimeout(() => finish(() => reject(new Error('timeout'))), 8000);
    if (player.isLoaded && player.duration > 0) finish(() => resolve(player.duration));
  });
}
