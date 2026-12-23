const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i;
/** A picked file is a video clip: by its MIME type when the picker gives one, else by extension. */
export function isVideoFile(name: string, mimeType?: string | null): boolean {
  if (mimeType) return mimeType.toLowerCase().startsWith('video/');
  return VIDEO_EXT.test(name);
}
