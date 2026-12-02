import { describe, expect, it } from "vitest";
import { LOOP_HANDLE_HIT_PX, clampLoop, clampView, hitTestLoopEdge, msToX, xToMs, zoomAround } from "./timeline";

describe("timeline helpers", () => {
  it("clampLoop orders endpoints, stays in duration, and keeps a usable minimum range", () => {
    expect(clampLoop(800, 200, 1000)).toEqual({ startMs: 200, endMs: 800 });
    expect(clampLoop(-50, 20, 1000)).toEqual({ startMs: 0, endMs: 100 });
    expect(clampLoop(980, 2000, 1000)).toEqual({ startMs: 900, endMs: 1000 });
    expect(clampLoop(5, 5, 40)).toEqual({ startMs: 0, endMs: 40 });
  });
  it("msToX / xToMs round-trip", () => {
    expect(msToX(5000, 4000, 2000, 400)).toBe(200);
    expect(xToMs(200, 4000, 2000, 400)).toBe(5000);
    expect(xToMs(msToX(1234, 1000, 8000, 320), 1000, 8000, 320)).toBeCloseTo(1234);
  });

  it("clampView keeps window inside the duration", () => {
    expect(clampView(-500, 5000, 20000, 2000)).toEqual({ start: 0, view: 5000 });
    expect(clampView(19000, 5000, 20000, 2000)).toEqual({ start: 15000, view: 5000 });
    expect(clampView(0, 500, 20000, 2000).view).toBe(2000);
    expect(clampView(0, 90000, 20000, 2000)).toEqual({ start: 0, view: 20000 });
    expect(clampView(3000, 5000, 1500, 2000)).toEqual({ start: 0, view: 1500 });
  });

  it("zoomAround keeps the anchor at the same screen fraction", () => {
    const z = zoomAround(10000, 8000, 14000, 2, 60000, 2000);
    expect(z.view).toBe(4000);
    expect((14000 - z.start) / z.view).toBeCloseTo(0.5);
  });

  it("zoomAround respects min and max window", () => {
    expect(zoomAround(0, 3000, 1500, 10, 60000, 2000).view).toBe(2000);
    const out = zoomAround(10000, 30000, 20000, 0.1, 60000, 2000);
    expect(out).toEqual({ start: 0, view: 60000 });
  });

  it("zoomAround clamps at the edges", () => {
    const z = zoomAround(0, 10000, 0, 2, 60000, 2000);
    expect(z.start).toBe(0);
    expect(z.view).toBe(5000);
  });

  it("hitTestLoopEdge uses 24px touch tolerance, resolves overlapping handles by proximity, and detects range/outside", () => {
    expect(LOOP_HANDLE_HIT_PX).toBe(24);
    expect(hitTestLoopEdge(76, 100, 300)).toBe("start");
    expect(hitTestLoopEdge(124, 100, 300)).toBe("start");
    expect(hitTestLoopEdge(276, 100, 300)).toBe("end");
    expect(hitTestLoopEdge(324, 100, 300)).toBe("end");
    expect(hitTestLoopEdge(200, 100, 300)).toBe("range");
    expect(hitTestLoopEdge(75, 100, 300)).toBeNull();
    expect(hitTestLoopEdge(325, 100, 300)).toBeNull();

    // Narrow loop where start and end 24px zones overlap: picks closest edge
    expect(hitTestLoopEdge(105, 100, 120)).toBe("start");
    expect(hitTestLoopEdge(115, 100, 120)).toBe("end");
    expect(hitTestLoopEdge(110, 100, 120)).toBe("start");
  });
});
