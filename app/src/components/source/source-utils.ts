import { createAudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import { fmtTime } from '@/lib/music';

/** No fixed 30 s window (owner rule): any length up to this safety cap, in seconds. */
export const MAX_SEL = 600;
export const MIN_SEL = 2;
/** Biggest file the server accepts (HTTP 413 above this). */
export const MAX_FILE_BYTES = 300 * 1024 * 1024;

/** Rough processing estimate on the home PC: ~1.5 s per second of audio, never under 40 s. */
export const estimateSec = (sec: number) => Math.max(40, sec * 1.5);

export function fmtEta(sec: number): string {
  return sec < 90 ? `${Math.round(sec / 10) * 10} วินาที` : `${Math.round(sec / 60)} นาที`;
}

export function goHint(sec: number): string {
  return `${Platform.OS === 'web' ? 'ส่งเฉพาะช่วงที่เลือก' : 'ส่งทั้งไฟล์และถอดเฉพาะช่วงที่เลือก'} ${fmtTime(sec)} · ใช้เวลาประมาณ ${fmtEta(estimateSec(sec))}${sec > 60 ? ' · ช่วงสั้นเสร็จเร็วกว่า' : ''}`;
}

/** Keep a selection inside the clip, between MIN_SEL and MAX_SEL long. `which` = the edge being dragged. */
export function clampSel(a: number, b: number, dur: number, which?: 'a' | 'b'): [number, number] {
  const min = Math.min(MIN_SEL, dur);
  a = Math.max(0, Math.min(a, dur));
  b = Math.max(0, Math.min(b, dur));
  if (b - a > MAX_SEL) { if (which === 'a') a = b - MAX_SEL; else b = a + MAX_SEL; }
  if (b - a < min) { if (which === 'a') a = b - min; else b = a + min; }
  return [Math.max(0, a), Math.min(dur, b)];
}

export const defaultSel = (dur: number): [number, number] => [0, Math.min(dur, MAX_SEL)];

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

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i;
/** A picked file is a video clip: by its MIME type when the picker gives one, else by extension. */
export function isVideoFile(name: string, mimeType?: string | null): boolean {
  if (mimeType) return mimeType.toLowerCase().startsWith('video/');
  return VIDEO_EXT.test(name);
}

export function recordingName(): string {
  try {
    return `บันทึกเสียง ${new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })}`;
  } catch {
    return 'บันทึกเสียง';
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
