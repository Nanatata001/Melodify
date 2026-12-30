import { Platform } from 'react-native';

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i;
/** A picked file is a video clip: by its MIME type when the picker gives one, else by extension. */
export function isVideoFile(name: string, mimeType?: string | null): boolean {
  if (mimeType) return mimeType.toLowerCase().startsWith('video/');
  return VIDEO_EXT.test(name);
}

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

/** Whether a file named like a video shows one. Web asks the browser: a .webm or .mp4 can hold sound alone. */
export async function hasPicture(uri: string): Promise<boolean> {
  return Platform.OS !== 'web' || (await readVideoAspect(uri)) !== null;
}
