/** A parsed YouTube video link suitable for embedding in an iframe. */
export interface YouTubeLink {
  videoId: string;
  embedUrl: string;
}

export type YouTubeLinkFailureCode =
  | "empty"
  | "invalid-url"
  | "unsupported-protocol"
  | "unsupported-host"
  | "unsupported-path"
  | "missing-video-id"
  | "invalid-video-id";

export type YouTubeLinkResult =
  | { ok: true; value: YouTubeLink }
  | { ok: false; code: YouTubeLinkFailureCode; message: string };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

function fail(code: YouTubeLinkFailureCode, message: string): YouTubeLinkResult {
  return { ok: false, code, message };
}

/**
 * Parse a user-supplied YouTube URL without making a network request.
 * Supports watch, youtu.be, embed, shorts, live, and legacy /v/ links. The
 * returned embed URL is rebuilt from the validated ID on a fixed HTTPS host;
 * no input URL parameters or hostnames are carried into it.
 */
export function parseYouTubeLink(input: string): YouTubeLinkResult {
  const trimmed = input.trim();
  if (!trimmed) return fail("empty", "กรุณาวางลิงก์วิดีโอ YouTube ก่อน");

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return fail("invalid-url", "ลิงก์นี้ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return fail("unsupported-protocol", "รองรับเฉพาะลิงก์ http หรือ https ของ YouTube");
  }
  if (url.username || url.password || url.port) {
    return fail("unsupported-host", "กรุณาใช้ลิงก์วิดีโอ YouTube มาตรฐานโดยไม่ระบุพอร์ตหรือข้อมูลยืนยันตัวตน");
  }

  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return fail("unsupported-host", "ลิงก์นี้ไม่ใช่โดเมนของ YouTube ที่รองรับ");
  }

  let videoId: string | undefined;
  if (host === "youtu.be" || host === "www.youtu.be") {
    const match = url.pathname.match(/^\/([^/]+)\/?$/);
    if (match) videoId = match[1];
    else return fail("unsupported-path", "กรุณาใช้ลิงก์ youtu.be ที่ชี้ไปยังวิดีโอเดียวโดยตรง");
  } else if (url.pathname === "/watch" || url.pathname === "/watch/") {
    const ids = url.searchParams.getAll("v");
    if (ids.length > 1) return fail("invalid-video-id", "ลิงก์นี้มีรหัสวิดีโอมากกว่าหนึ่งรายการ");
    videoId = ids[0];
    if (!videoId) return fail("missing-video-id", "ไม่พบรหัสวิดีโอในลิงก์ YouTube นี้");
  } else {
    const match = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)\/?$/);
    if (match) videoId = match[1];
    else return fail("unsupported-path", "กรุณาใช้ลิงก์วิดีโอ YouTube แบบปกติ, Shorts, Live หรือ youtu.be");
  }

  if (!videoId) return fail("missing-video-id", "ไม่พบรหัสวิดีโอในลิงก์ YouTube นี้");
  if (!VIDEO_ID.test(videoId)) return fail("invalid-video-id", "รหัสวิดีโอ YouTube ในลิงก์ไม่ถูกต้อง");

  return {
    ok: true,
    value: {
      videoId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    },
  };
}
