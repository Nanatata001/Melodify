import { describe, expect, it } from "vitest";
import { parseYouTubeLink } from "./youtube-link";

describe("parseYouTubeLink", () => {
  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42",
    "http://m.youtube.com/watch/?feature=share&v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ?t=42",
    "https://www.youtu.be/dQw4w9WgXcQ/",
    "https://youtube.com/embed/dQw4w9WgXcQ?start=10",
    "https://youtube.com/shorts/dQw4w9WgXcQ",
    "https://youtube.com/live/dQw4w9WgXcQ",
    "https://youtube.com/v/dQw4w9WgXcQ",
  ])("accepts supported video URL %s", (url) => {
    expect(parseYouTubeLink(url)).toEqual({
      ok: true,
      value: {
        videoId: "dQw4w9WgXcQ",
        embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      },
    });
  });

  it("trims surrounding whitespace", () => {
    expect(parseYouTubeLink("  https://youtu.be/dQw4w9WgXcQ  ").ok).toBe(true);
  });

  it.each([
    ["", "empty"],
    ["not a URL", "invalid-url"],
    ["ftp://youtube.com/watch?v=dQw4w9WgXcQ", "unsupported-protocol"],
    ["https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ", "unsupported-host"],
    ["https://youtube.com@evil.test/watch?v=dQw4w9WgXcQ", "unsupported-host"],
    ["https://youtube.com:8443/watch?v=dQw4w9WgXcQ", "unsupported-host"],
    ["https://youtube.com/channel/123", "unsupported-path"],
    ["https://youtube.com/watch", "missing-video-id"],
    ["https://youtube.com/watch?v=short", "invalid-video-id"],
    ["https://youtube.com/watch?v=dQw4w9WgXcQ&v=aaaaaaaaaaa", "invalid-video-id"],
    ["https://youtu.be/dQw4w9WgXcQ/extra", "unsupported-path"],
  ] as const)("rejects unsupported input with a polite Thai reason: %s", (url, code) => {
    const result = parseYouTubeLink(url);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(code);
      expect(result.message.trim().length).toBeGreaterThan(0);
      expect(result.message).toMatch(/[\u0E00-\u0E7F]/);
    }
  });
});
