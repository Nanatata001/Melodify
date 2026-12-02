import { describe, expect, it } from "vitest";
import { selectedSegmentWav } from "./segmentwav";

function audioBuffer(samples: number[], sampleRate = 8): AudioBuffer {
  const channel = Float32Array.from(samples);
  return {
    duration: channel.length / sampleRate,
    length: channel.length,
    numberOfChannels: 1,
    sampleRate,
    getChannelData: () => channel,
  } as unknown as AudioBuffer;
}

describe("selectedSegmentWav", () => {
  it("encodes only the requested second-based interval as mono PCM16 WAV", async () => {
    const file = selectedSegmentWav(audioBuffer([-1, -0.5, 0, 0.5, 1, 0, 0, 0]), 0.25, 0.75, "song.mp3");
    const bytes = await file.arrayBuffer();
    const view = new DataView(bytes);
    expect(file.name).toBe("song.segment.wav");
    expect(view.getUint32(24, true)).toBe(8);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(16384);
    expect(view.getInt16(48, true)).toBe(32767);
    expect(view.getInt16(50, true)).toBe(0);
  });

  it("rejects a range not covered by the loaded audio", () => {
    expect(() => selectedSegmentWav(audioBuffer([0, 0, 0, 0]), 0, 1, "song.wav")).toThrow("ไม่ครอบคลุมช่วงที่เลือก");
  });
});
