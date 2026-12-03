import { describe, expect, it } from "vitest";
import fixture from "../../../eval/fixtures/legato_portable.json";
import { legatoFeatures, predictLegato, validateLegatoModel } from "./legato-model";
import { DEFAULT_CONFIG, hfcEnergy, hfcHit, tagLegato, tagLegatoModel } from "./pipeline";
import type { Note } from "./notes";

describe("portable legato model", () => {
  it("matches Python's audio features and tree scores", () => {
    const { sample_rate: sr, model } = fixture;
    expect(validateLegatoModel(model)).toBe(true);
    const y = Float32Array.from({ length: fixture.length }, (_, i) => .3 * Math.sin(2 * Math.PI * 440 * i / sr) + (i >= 1024 ? .1 * Math.sin(2 * Math.PI * 3500 * i / sr) : 0));
    for (const c of fixture.cases) {
      const actual = legatoFeatures(y, sr, c.center / sr, 60, 62, .25, .25, .8, .7);
      actual.forEach((v, i) => expect(v).toBeCloseTo(c.features[i], 6));
      expect(predictLegato(model, actual)).toBeCloseTo(c.probability, 10);
    }
  });
  it("matches Python's HFC band energy and detection decisions", () => {
    const sr = fixture.sample_rate;
    const y = Float32Array.from({ length: fixture.length }, (_, i) => .3 * Math.sin(2 * Math.PI * 440 * i / sr) + (i >= 1024 ? .1 * Math.sin(2 * Math.PI * 3500 * i / sr) : 0));
    const band = hfcEnergy(y, sr), times = Float64Array.from({ length: 9 }, (_, i) => i * 256 / sr);
    expect(band.length).toBe(fixture.hfc.band.length);
    band.forEach((x, i) => expect(Math.abs(x - fixture.hfc.band[i])).toBeLessThan(1e-5 * Math.max(1, fixture.hfc.band[i])));
    expect(Array.from(times, (_, i) => hfcHit(band, times, i, sr, 3, 1.7))).toEqual(fixture.hfc.hits);
  });
  it("rejects malformed models, including cycles and numeric strings", () => {
    const bad = structuredClone(fixture.model);
    bad.trees[0].left[0] = 0;
    expect(validateLegatoModel(bad)).toBe(false);
    expect(validateLegatoModel({ ...fixture.model, learning_rate: "0.4" })).toBe(false);
    expect(validateLegatoModel(null)).toBe(false);
  });
  it("keeps HFC veto and marks model suggestions for review", () => {
    const sr = fixture.sample_rate, times = Float64Array.from({ length: 50 }, (_, i) => i * 256 / sr);
    const band = new Float64Array(100).fill(1); band.fill(1000, 10);
    const notes = (): Note[] => [60, 62].map((pitch, i) => ({ start: i * 10, end: (i + 1) * 10, pitch, amp: .8, bends: null, tag: null }));
    const cfg = { ...DEFAULT_CONFIG, legato_hfc: true }, hfcCase = notes();
    tagLegato(hfcCase, [], cfg, null, null, null, null, band, times, sr);
    expect(hfcCase[1].tag).toBeNull();
    const model = { ...fixture.model, base: 2, trees: [] }, y = new Float32Array(sr);
    tagLegatoModel(hfcCase, cfg, null, null, y, sr, times, model, band, [], null, null);
    expect(hfcCase[1].tag).toBeNull();
    const suggested = notes();
    tagLegatoModel(suggested, DEFAULT_CONFIG, null, null, y, sr, times, model, null, [], null, null);
    expect(suggested[1]).toMatchObject({ tag: "h", legatoConf: .35 });
  });
});
