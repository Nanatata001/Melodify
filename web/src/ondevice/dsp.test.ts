import { describe, expect, it } from "vitest";
import { fft, resample } from "./dsp";
import { peakPick } from "./librosa";
import { frameTimes } from "./model";

describe("fft", () => {
  it("matches a direct DFT", () => {
    const n = 16;
    const x = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1));
    const re = Float64Array.from(x);
    const im = new Float64Array(n);
    fft(re, im);
    for (let k = 0; k < n; k++) {
      let r = 0;
      let j = 0;
      for (let t = 0; t < n; t++) {
        r += x[t] * Math.cos((-2 * Math.PI * k * t) / n);
        j += x[t] * Math.sin((-2 * Math.PI * k * t) / n);
      }
      expect(re[k]).toBeCloseTo(r, 9);
      expect(im[k]).toBeCloseTo(j, 9);
    }
  });
});

describe("resample", () => {
  it("keeps a tone's pitch and level from 48 kHz to 22.05 kHz", () => {
    const f = 440;
    const y = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / 48000));
    const out = resample(y, 22050 / 48000);
    expect(out.length).toBe(22050);
    let err = 0;
    for (let i = 2000; i < 20000; i++) err = Math.max(err, Math.abs(out[i] - 0.5 * Math.sin((2 * Math.PI * f * i) / 22050)));
    expect(err).toBeLessThan(2e-3);
  });

  it("removes content above the new Nyquist", () => {
    const y = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * 15000 * i) / 48000));
    const out = resample(y, 22050 / 48000);
    let peak = 0;
    for (let i = 2000; i < 20000; i++) peak = Math.max(peak, Math.abs(out[i]));
    expect(peak).toBeLessThan(1e-3);
  });
});

describe("peakPick", () => {
  it("finds peaks above the local mean and respects wait", () => {
    const x = new Float64Array(40);
    x[5] = 1;
    x[7] = 0.9; // within wait of 5
    x[20] = 0.8;
    expect(peakPick(x, 2, 1, 8, 9, 0.2, 4)).toEqual([5, 20]);
  });
});

describe("frameTimes", () => {
  it("follows basic-pitch's per-window grid shift", () => {
    const t = frameTimes(400);
    expect(t[1]).toBeCloseTo(256 / 22050, 9);
    expect(t[172] - t[171]).toBeLessThan(256 / 22050); // the grid jumps back slightly at each 2 s window
  });
});
