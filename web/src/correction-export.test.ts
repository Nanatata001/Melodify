import { describe, expect, it } from "vitest";
import { makeCorrectionBundle } from "./correction-export";

describe("makeCorrectionBundle", () => {
  it("embeds the selected WAV bytes and the raw, edited, and operation data", async () => {
    const clip = new File([new Uint8Array([82, 73, 70, 70, 1, 2, 3])], "song.segment.wav", { type: "audio/wav" });
    const bundle = await makeCorrectionBundle(clip, {
      jobId: 7,
      audioSha: "clip-sha",
      sourceFilename: "song.mp3",
      rawResult: { events: [], instrument: "phin", estimated_bpm: null, detected_root_midi: null, timings_ms: {} },
      editedEvents: [],
      editOps: [{ op: "delete", index: 0, t: 12 }],
      meta: { lai: "yai" },
    });
    const embedded = Uint8Array.from(atob(bundle.audio_clip.data), (c) => c.charCodeAt(0));
    expect(bundle.audio_clip.encoding).toBe("base64");
    expect(bundle.audio_clip.filename).toBe("song.segment.wav");
    expect([...embedded]).toEqual([82, 73, 70, 70, 1, 2, 3]);
    expect(bundle.raw_result.instrument).toBe("phin");
    expect(bundle.edited_events).toEqual([]);
    expect(bundle.edit_ops).toHaveLength(1);
  });
});
