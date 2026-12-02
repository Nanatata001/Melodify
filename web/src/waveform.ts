/** Overview waveform with a draggable segment, and a zoomed note lane for the segment. */
import type { PitchContourEvent } from "./events";

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function setupCanvas(c: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export function peaksOf(buf: AudioBuffer, from = 0, to = buf.duration, n = 1000): Float32Array {
  const data = buf.getChannelData(0);
  const a = Math.floor(from * buf.sampleRate);
  const b = Math.min(data.length, Math.floor(to * buf.sampleRate));
  const out = new Float32Array(n);
  const step = Math.max(1, (b - a) / n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    const s = Math.floor(a + i * step);
    const e = Math.min(b, Math.floor(a + (i + 1) * step));
    for (let k = s; k < e; k += 4) m = Math.max(m, Math.abs(data[k]));
    out[i] = m;
  }
  return out;
}

function drawPeaks(ctx: CanvasRenderingContext2D, peaks: Float32Array, w: number, h: number, color: string) {
  const max = peaks.reduce((m, v) => Math.max(m, v), 0.001);
  ctx.fillStyle = color;
  for (let x = 0; x < w; x++) {
    const v = peaks[Math.floor((x / w) * peaks.length)] / max;
    const ph = Math.max(1, v * h * 0.9);
    ctx.fillRect(x, (h - ph) / 2, 1, ph);
  }
}

/** Longest range one transcription may cover. Matches the server default MELODIFY_MAX_SEGMENT_S. */
export const MAX_SEGMENT_S = 600;

export class Overview {
  buffer: AudioBuffer | null = null;
  start = 0;
  end = 30;
  maxLen = MAX_SEGMENT_S;
  playhead: number | null = null;
  onSelect: (start: number, end: number) => void = () => {};
  private peaks: Float32Array | null = null;
  private drag: { mode: "move" | "start" | "end"; x0: number; s0: number; e0: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "slider");
    this.updateAria();
    canvas.addEventListener("pointerdown", (ev) => this.down(ev));
    canvas.addEventListener("keydown", (ev) => this.key(ev));
    window.addEventListener("pointermove", (ev) => this.move(ev));
    window.addEventListener("pointerup", () => (this.drag = null));
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  private updateAria() {
    this.canvas.setAttribute("aria-valuetext", `ช่วง ${this.start.toFixed(1)} ถึง ${this.end.toFixed(1)} วินาที`);
    if (this.buffer) {
      this.canvas.setAttribute("aria-valuemin", "0");
      this.canvas.setAttribute("aria-valuemax", this.buffer.duration.toFixed(1));
      this.canvas.setAttribute("aria-valuenow", this.start.toFixed(1));
    }
  }

  setBuffer(buf: AudioBuffer, start = 0, end?: number) {
    this.buffer = buf;
    this.peaks = peaksOf(buf, 0, buf.duration, 2000);
    this.start = Math.min(start, buf.duration);
    this.end = Math.min(buf.duration, end ?? start + this.maxLen);
    this.draw();
    this.updateAria();
    this.onSelect(this.start, this.end);
  }

  /** Clamp and set the active `[startS, endS]` window within `[0, duration]` and max 30s. */
  setSelection(startS: number, endS: number, notify = true) {
    if (!this.buffer || !Number.isFinite(startS) || !Number.isFinite(endS)) return;
    const dur = this.buffer.duration;
    const minLen = Math.min(1, dur);
    const s = Math.max(0, Math.min(dur - minLen, startS));
    let e = Math.min(dur, Math.max(s + minLen, endS));
    if (e - s > this.maxLen) e = s + this.maxLen;
    this.start = s;
    this.end = e;
    this.draw();
    this.updateAria();
    if (notify) this.onSelect?.(this.start, this.end);
  }

  private key(ev: KeyboardEvent) {
    if (!this.buffer || ev.ctrlKey || ev.metaKey) return;
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    const dir = ev.key === "ArrowRight" ? 1 : -1;
    const step = ev.shiftKey ? 0.25 : 1;
    const delta = dir * step;
    const dur = this.buffer.duration;
    if (ev.altKey) {
      const minEnd = Math.min(dur, this.start + Math.min(1, dur));
      const newEnd = Math.max(minEnd, Math.min(dur, this.start + this.maxLen, this.end + delta));
      this.setSelection(this.start, newEnd, true);
    } else {
      const len = Math.min(this.maxLen, dur, Math.max(Math.min(1, dur), this.end - this.start));
      const newStart = Math.max(0, Math.min(dur - len, this.start + delta));
      this.setSelection(newStart, newStart + len, true);
    }
  }

  private t(x: number) {
    return (x / this.canvas.clientWidth) * (this.buffer?.duration ?? 1);
  }
  private x(t: number) {
    return (t / (this.buffer?.duration ?? 1)) * this.canvas.clientWidth;
  }

  private down(ev: PointerEvent) {
    if (!this.buffer) return;
    const x = ev.offsetX;
    const xs = this.x(this.start);
    const xe = this.x(this.end);
    if (Math.abs(x - xs) < 8) this.drag = { mode: "start", x0: x, s0: this.start, e0: this.end };
    else if (Math.abs(x - xe) < 8) this.drag = { mode: "end", x0: x, s0: this.start, e0: this.end };
    else if (x > xs && x < xe) this.drag = { mode: "move", x0: x, s0: this.start, e0: this.end };
    else {
      // Tapping outside the selection moves it there, keeping the length the user chose.
      const len = Math.min(this.maxLen, this.buffer.duration, Math.max(1, this.end - this.start));
      const s = Math.max(0, Math.min(this.buffer.duration - len, this.t(x) - len / 2));
      this.start = s;
      this.end = s + len;
      this.drag = { mode: "move", x0: x, s0: this.start, e0: this.end };
      this.draw();
      this.updateAria();
      this.onSelect(this.start, this.end); // a tap with no drag must still update what gets sent
    }
  }

  private move(ev: PointerEvent) {
    if (!this.drag || !this.buffer) return;
    const rect = this.canvas.getBoundingClientRect();
    const dt = this.t(ev.clientX - rect.left) - this.t(this.drag.x0);
    const dur = this.buffer.duration;
    const { s0, e0 } = this.drag;
    if (this.drag.mode === "move") {
      const len = e0 - s0;
      this.start = Math.max(0, Math.min(dur - len, s0 + dt));
      this.end = this.start + len;
    } else if (this.drag.mode === "start") {
      this.start = Math.max(0, Math.max(e0 - this.maxLen, Math.min(e0 - 1, s0 + dt)));
    } else {
      this.end = Math.min(dur, Math.min(s0 + this.maxLen, Math.max(s0 + 1, e0 + dt)));
    }
    this.draw();
    this.updateAria();
    this.onSelect(this.start, this.end);
  }

  draw() {
    const { ctx, w, h } = setupCanvas(this.canvas);
    ctx.clearRect(0, 0, w, h);
    if (!this.peaks || !this.buffer) return;
    drawPeaks(ctx, this.peaks, w, h, cssVar("--wave"));
    const xs = this.x(this.start);
    const xe = this.x(this.end);
    ctx.fillStyle = cssVar("--sel");
    ctx.fillRect(xs, 0, xe - xs, h);
    ctx.fillStyle = cssVar("--accent");
    ctx.fillRect(xs, 0, 2, h);
    ctx.fillRect(xe - 2, 0, 2, h);
    if (this.playhead !== null) {
      ctx.fillStyle = cssVar("--fg");
      ctx.fillRect(this.x(this.playhead), 0, 1, h);
    }
  }
}

/** Zoomed view of the transcribed segment: waveform + one block per note. */
export class NoteLane {
  segStart = 0;
  segEnd = 1;
  events: PitchContourEvent[] = [];
  selected: number | null = null;
  playheadMs: number | null = null;
  labels: string[] = [];
  flags: string[] = []; // "", "unsure", "offscale"
  onPick: (index: number) => void = () => {};
  onInsert: (ms: number, midi: number) => void = () => {};
  private peaks: Float32Array | null = null;
  private lo = 55;
  private hi = 80;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.addEventListener("pointerdown", (ev) => this.click(ev));
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  setSegment(buf: AudioBuffer | null, start: number, end: number) {
    this.segStart = start;
    this.segEnd = end;
    this.peaks = buf ? peaksOf(buf, start, end, 1500) : null;
    this.draw();
  }

  setNotes(events: PitchContourEvent[], labels: string[], flags: string[], selected: number | null) {
    this.events = events;
    this.labels = labels;
    this.flags = flags;
    this.selected = selected;
    if (events.length) {
      this.lo = Math.min(...events.map((e) => e.midi_pitch)) - 2;
      this.hi = Math.max(...events.map((e) => e.midi_pitch)) + 2;
    }
    this.draw();
  }

  private msX(ms: number) {
    return (ms / 1000 / (this.segEnd - this.segStart)) * this.canvas.clientWidth;
  }
  private midiY(m: number) {
    const h = this.canvas.clientHeight;
    return h - 6 - ((m - this.lo) / Math.max(1, this.hi - this.lo)) * (h - 18);
  }

  private click(ev: PointerEvent) {
    const x = ev.offsetX;
    const y = ev.offsetY;
    const hit = this.events.findIndex((e) => {
      const x0 = this.msX(e.start_ms);
      const x1 = Math.max(x0 + 8, this.msX(e.end_ms));
      const yy = this.midiY(e.midi_pitch);
      return x >= x0 - 2 && x <= x1 && Math.abs(y - yy) <= 9;
    });
    if (hit >= 0) return this.onPick(hit);
    const ms = (x / this.canvas.clientWidth) * (this.segEnd - this.segStart) * 1000;
    const h = this.canvas.clientHeight;
    const midi = Math.round(this.lo + ((h - 6 - y) / (h - 18)) * (this.hi - this.lo));
    this.onInsert(ms, midi);
  }

  draw() {
    const { ctx, w, h } = setupCanvas(this.canvas);
    ctx.clearRect(0, 0, w, h);
    if (this.peaks) {
      ctx.globalAlpha = 0.35;
      drawPeaks(ctx, this.peaks, w, h, cssVar("--wave"));
      ctx.globalAlpha = 1;
    }
    ctx.font = "13px system-ui, 'Noto Sans Thai', sans-serif";
    ctx.textBaseline = "middle";
    this.events.forEach((e, i) => {
      const x0 = this.msX(e.start_ms);
      const x1 = Math.max(x0 + 8, this.msX(e.end_ms));
      const y = this.midiY(e.midi_pitch);
      const flag = this.flags[i];
      ctx.fillStyle = i === this.selected ? cssVar("--accent") : flag === "unsure" ? cssVar("--unsure") : flag === "offscale" ? cssVar("--offscale") : cssVar("--note");
      ctx.fillRect(x0, y - 7, x1 - x0, 14);
      ctx.fillStyle = cssVar("--fg");
      ctx.fillText(this.labels[i] ?? "", x0 + 2, y - 15);
    });
    if (this.playheadMs !== null) {
      ctx.fillStyle = cssVar("--fg");
      ctx.fillRect(this.msX(this.playheadMs), 0, 1, h);
    }
  }
}
