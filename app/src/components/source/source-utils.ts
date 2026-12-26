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

/** Give up on reading a video's size after this long; the preview then keeps its 16:9 frame. */
const META_TIMEOUT_MS = 8000;

/**
 * Width / height of a video file on web, where expo-video reports no track sizes. Resolves null on
 * native (the player's sourceLoad event has the size there) or when the browser cannot read it.
 */
export function readVideoAspect(uri: string): Promise<number | null> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const v = document.createElement('video');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (aspect: number | null) => {
      if (timer) clearTimeout(timer);
      v.onloadedmetadata = null;
      v.onerror = null;
      v.removeAttribute('src');
      v.load();
      resolve(aspect);
    };
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => done(v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : null);
    v.onerror = () => done(null);
    timer = setTimeout(() => done(null), META_TIMEOUT_MS);
    v.src = uri;
  });
}

export { isVideoFile } from '@/lib/media-kind';

export function recordingName(lang: string, name: string): string {
  try {
    return `${name} ${new Date().toLocaleDateString(lang, { day: 'numeric', month: 'short' })}`;
  } catch {
    return name;
  }
}

/** Length of a local audio/video file in seconds. Rejects when the file cannot be read. */
export function readDuration(uri: string): Promise<number> {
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
