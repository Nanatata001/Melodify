/** Mini timeline bar: waveform, bar lines, note bars, playhead; pan/zoom/seek by pointer, wheel and pinch. */

export interface TimelineNote {
  startMs: number;
  endMs: number;
  midi: number;
  flag?: "" | "unsure" | "offscale";
}

export interface View {
  start: number;
  view: number;
}

export interface PracticeLoop { startMs: number; endMs: number; enabled: boolean }
export function clampLoop(startMs: number, endMs: number, durationMs: number) {
  const d = Math.max(0, durationMs), min = Math.min(100, d);
  let a = Math.max(0, Math.min(d, Math.min(startMs, endMs)));
  let b = Math.max(0, Math.min(d, Math.max(startMs, endMs)));
  if (b - a < min) { b = Math.min(d, a + min); a = Math.max(0, b - min); }
  return { startMs: a, endMs: b };
}

export const MIN_VIEW_MS = 2000;

export function msToX(ms: number, viewStartMs: number, viewMs: number, width: number): number {
  return ((ms - viewStartMs) / viewMs) * width;
}

export function xToMs(x: number, viewStartMs: number, viewMs: number, width: number): number {
  return viewStartMs + (x / width) * viewMs;
}

/** Keep the window inside [0, duration] with length between minMs (or duration if shorter) and duration. */
export function clampView(startMs: number, viewMs: number, durationMs: number, minMs = MIN_VIEW_MS): View {
  const dur = Math.max(0, durationMs);
  const view = Math.min(dur, Math.max(Math.min(minMs, dur), viewMs));
  const start = Math.min(Math.max(0, dur - view), Math.max(0, startMs));
  return { start, view };
}

/** factor > 1 zooms in (shorter window). The anchor time keeps its screen position. */
export function zoomAround(viewStart: number, viewMs: number, anchorMs: number, factor: number, durationMs: number, minMs = MIN_VIEW_MS): View {
  const f = factor > 0 && isFinite(factor) ? factor : 1;
  const frac = viewMs > 0 ? (anchorMs - viewStart) / viewMs : 0;
  const nv = Math.min(durationMs, Math.max(Math.min(minMs, durationMs), viewMs / f));
  return clampView(anchorMs - frac * nv, nv, durationMs, minMs);
}

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function reducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const TAP_SLOP = 6;

export const LOOP_HANDLE_HIT_PX = 24;

/** Hit-test pointer x against a loop range's start/end handles and interior. */
export function hitTestLoopEdge(
  x: number,
  startX: number,
  endX: number,
  hitPx = LOOP_HANDLE_HIT_PX,
): "start" | "end" | "range" | null {
  if (!Number.isFinite(x) || !Number.isFinite(startX) || !Number.isFinite(endX)) return null;
  const tol = Math.max(0, Number.isFinite(hitPx) ? hitPx : LOOP_HANDLE_HIT_PX);
  const nearStart = Math.abs(x - startX) <= tol;
  const nearEnd = Math.abs(x - endX) <= tol;
  if (nearStart && nearEnd) {
    return Math.abs(x - startX) <= Math.abs(x - endX) ? "start" : "end";
  }
  if (nearStart) return "start";
  if (nearEnd) return "end";
  if (x > startX && x < endX) return "range";
  return null;
}

export class Timeline {
  follow = true;
  onSeek?: (ms: number) => void;
  onView?: (startMs: number, endMs: number) => void;
  onLoopChange?: (startMs: number, endMs: number, enabled: boolean) => void;

  private durationMs = 0;
  private notes: TimelineNote[] = [];
  private bars: number[] = [];
  private peaks: Float32Array | null = null;
  private lo = 55;
  private hi = 80;
  private start = 0;
  private view = 1;
  private playhead: number | null = null;
  private selected: number | null = null;
  private loop: PracticeLoop = { startMs: 0, endMs: 0, enabled: false };
  private loopDrag: { pointerId: number; edge: "start" | "end" | "range"; x: number; startMs: number; endMs: number } | null = null;
  private raf = 0;
  private tween: { from: number; to: number; t0: number } | null = null;

  private pointers = new Map<number, { x: number; y: number }>();
  private down: { x: number; start: number } | null = null;
  private moved = false;
  private pinch: { dist: number; view: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    canvas.addEventListener("pointerup", (e) => this.onUp(e));
    canvas.addEventListener("pointercancel", (e) => this.onUp(e, true));
    canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.schedule()).observe(canvas);
  }

  get visibleMs() {
    return this.view;
  }

  setData(o: { durationMs: number; notes: TimelineNote[]; barStartsMs: number[]; peaks?: Float32Array }) {
    this.durationMs = Math.max(0, o.durationMs);
    this.notes = o.notes;
    this.bars = o.barStartsMs;
    this.peaks = o.peaks ?? null;
    this.loop = { ...clampLoop(this.loop.startMs, this.loop.endMs, this.durationMs), enabled: this.loop.enabled };
    if (o.notes.length) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const n of o.notes) {
        if (n.midi < lo) lo = n.midi;
        if (n.midi > hi) hi = n.midi;
      }
      this.lo = lo - 1;
      this.hi = Math.max(hi + 1, this.lo + 6);
    }
    this.tween = null;
    this.fit();
  }

  setPlayhead(ms: number | null) {
    this.playhead = ms;
    if (ms !== null && this.follow && !this.pointers.size) {
      const end = this.start + this.view;
      if (ms < this.start || ms > end - this.view * 0.05) this.pageTo(ms);
    }
    this.schedule();
  }

  setSelected(index: number | null) {
    this.selected = index;
    this.schedule();
  }

  setLoop(startMs: number, endMs: number, enabled = true) {
    this.loop = { ...clampLoop(startMs, endMs, this.durationMs), enabled };
    this.schedule();
  }

  zoomIn() {
    this.zoomCentre(1.6);
  }
  zoomOut() {
    this.zoomCentre(1 / 1.6);
  }
  fit() {
    this.setView(0, this.durationMs);
  }

  draw() {
    this.render();
  }

  // ---- view -----------------------------------------------------------

  private setView(start: number, view: number, notify = true) {
    const v = clampView(start, view, this.durationMs);
    this.start = v.start;
    this.view = v.view;
    this.schedule();
    if (notify) this.onView?.(this.start, this.start + this.view);
  }

  private zoomCentre(f: number) {
    const anchor = this.playhead !== null && this.playhead >= this.start && this.playhead <= this.start + this.view ? this.playhead : this.start + this.view / 2;
    const z = zoomAround(this.start, this.view, anchor, f, this.durationMs);
    this.setView(z.start, z.view);
  }

  private pageTo(ms: number) {
    // Jump straight to the next page while following playback: an easing slide trails the sound.
    this.setView(clampView(ms - this.view * 0.1, this.view, this.durationMs).start, this.view);
  }

  private width() {
    return this.canvas.clientWidth || 1;
  }

  // ---- input ----------------------------------------------------------

  private localX(e: { clientX: number }) {
    return e.clientX - this.canvas.getBoundingClientRect().left;
  }

  private onDown(e: PointerEvent) {
    this.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: this.localX(e), y: e.clientY });
    this.tween = null;
    if (this.pointers.size === 1 && this.loop.enabled && this.durationMs > 0) {
      const x = this.localX(e), w = this.width();
      const sx = msToX(this.loop.startMs, this.start, this.view, w), ex = msToX(this.loop.endMs, this.start, this.view, w);
      const edge = hitTestLoopEdge(x, sx, ex);
      if (edge) {
        this.loopDrag = { pointerId: e.pointerId, edge, x, startMs: this.loop.startMs, endMs: this.loop.endMs };
        this.down = null; this.moved = true; return;
      }
    }
    if (this.pointers.size === 1) {
      this.down = { x: this.localX(e), start: this.start };
      this.moved = false;
    } else if (this.pointers.size === 2) {
      this.moved = true;
      this.down = null;
      this.pinch = { dist: this.pinchDist(), view: this.view };
    }
  }

  private pinchDist() {
    const [a, b] = [...this.pointers.values()];
    return Math.max(1, Math.abs(a.x - b.x));
  }

  private onMove(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.x = this.localX(e);
    p.y = e.clientY;
    const w = this.width();
    if (this.loopDrag?.pointerId === e.pointerId) {
      const delta = ((p.x - this.loopDrag.x) / w) * this.view;
      let a = this.loopDrag.startMs, b = this.loopDrag.endMs;
      if (this.loopDrag.edge === "start") a += delta;
      else if (this.loopDrag.edge === "end") b += delta;
      else {
        const length = b - a;
        a = Math.max(0, Math.min(this.durationMs - length, a + delta));
        b = a + length;
      }
      const range = clampLoop(a, b, this.durationMs);
      this.loop = { ...range, enabled: true };
      this.onLoopChange?.(range.startMs, range.endMs, true);
      this.schedule(); return;
    }
    if (this.pointers.size >= 2 && this.pinch) {
      const [a, b] = [...this.pointers.values()];
      const cx = (a.x + b.x) / 2;
      const anchor = xToMs(cx, this.start, this.view, w);
      const target = this.pinch.view * (this.pinch.dist / this.pinchDist());
      const z = zoomAround(this.start, this.view, anchor, this.view / target, this.durationMs);
      this.follow = false;
      this.setView(z.start, z.view);
    } else if (this.down) {
      const dx = p.x - this.down.x;
      if (!this.moved && Math.abs(dx) < TAP_SLOP) return;
      this.moved = true;
      this.follow = false;
      this.setView(this.down.start - (dx / w) * this.view, this.view);
    }
  }

  private onUp(e: PointerEvent, cancel = false) {
    if (!this.pointers.has(e.pointerId)) return;
    const wasTap = !cancel && !this.moved && this.pointers.size === 1 && this.down;
    if (this.loopDrag?.pointerId === e.pointerId) this.loopDrag = null;
    this.pointers.delete(e.pointerId);
    this.canvas.releasePointerCapture?.(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 1) {
      // continue panning with the remaining finger
      const [rest] = [...this.pointers.values()];
      this.down = { x: rest.x, start: this.start };
    } else if (this.pointers.size === 0) {
      this.down = null;
    }
    if (wasTap) {
      this.follow = true;
      this.onSeek?.(Math.min(this.durationMs, Math.max(0, xToMs(this.localX(e), this.start, this.view, this.width()))));
    }
  }

  private onWheel(e: WheelEvent) {
    if (!this.durationMs) return;
    e.preventDefault();
    const w = this.width();
    if (e.ctrlKey || e.metaKey) {
      const anchor = xToMs(this.localX(e), this.start, this.view, w);
      const z = zoomAround(this.start, this.view, anchor, Math.exp(-e.deltaY * 0.01), this.durationMs);
      this.follow = false;
      this.setView(z.start, z.view);
    } else {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.follow = false;
      this.setView(this.start + (d / w) * this.view, this.view);
    }
  }

  // ---- drawing --------------------------------------------------------

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private render() {
    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.t0) / 220);
      const e = 1 - Math.pow(1 - k, 3);
      const t = this.tween;
      if (k >= 1) this.tween = null;
      this.setView(t.from + (t.to - t.from) * e, this.view, k >= 1);
      return; // setView scheduled the next frame
    }
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!this.durationMs || w === 0 || h === 0) return;

    const vs = this.start;
    const vm = this.view;
    const ve = vs + vm;
    const X = (ms: number) => msToX(ms, vs, vm, w);

    // waveform
    if (this.peaks && this.peaks.length) {
      const peaks = this.peaks;
      let max = 0.001;
      for (let i = 0; i < peaks.length; i++) if (peaks[i] > max) max = peaks[i];
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = cssVar("--line");
      for (let x = 0; x < w; x++) {
        const i0 = Math.floor((xToMs(x, vs, vm, w) / this.durationMs) * peaks.length);
        const i1 = Math.max(i0 + 1, Math.floor((xToMs(x + 1, vs, vm, w) / this.durationMs) * peaks.length));
        let m = 0;
        for (let i = Math.max(0, i0); i < Math.min(peaks.length, i1); i++) if (peaks[i] > m) m = peaks[i];
        const ph = Math.max(1, (m / max) * h * 0.9);
        ctx.fillRect(x, (h - ph) / 2, 1, ph);
      }
      ctx.globalAlpha = 1;
    }

    // bar lines + numbers
    const muted = cssVar("--muted");
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const barPx = this.bars.length > 1 ? (X(this.bars[1]) - X(this.bars[0])) : w;
    const labelEvery = Math.max(1, Math.ceil(22 / Math.max(1, barPx)));
    ctx.fillStyle = muted;
    ctx.strokeStyle = muted;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    for (const b of this.bars) {
      if (b < vs || b > ve) continue;
      const x = Math.round(X(b)) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    this.bars.forEach((b, i) => {
      if (b < vs || b > ve || i % labelEvery) return;
      ctx.fillText(String(i + 1), X(b) + 3, 2);
    });

    // notes
    const top = 16;
    const bottom = h - 6;
    const span = Math.max(1, this.hi - this.lo);
    const nh = Math.max(3, Math.min(8, (bottom - top) / span));
    const colour = { note: cssVar("--note"), unsure: cssVar("--unsure"), offscale: cssVar("--offscale"), accent: cssVar("--accent") };
    if (this.loop.enabled && this.loop.endMs > this.loop.startMs) {
      const lx = X(this.loop.startMs), rx = X(this.loop.endMs);
      ctx.fillStyle = colour.accent; ctx.globalAlpha = 0.13; ctx.fillRect(lx, 0, rx - lx, h);
      ctx.globalAlpha = 0.9; ctx.strokeStyle = colour.accent; ctx.lineWidth = 2;
      for (const x of [lx, rx]) {
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); ctx.stroke();
        ctx.fillStyle = colour.accent; ctx.beginPath(); ctx.roundRect(x - 6, 0, 12, 18, 4); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    this.notes.forEach((n, i) => {
      if (n.endMs < vs || n.startMs > ve) return;
      const x0 = X(n.startMs);
      const x1 = Math.max(x0 + 2, X(n.endMs));
      const y = bottom - ((n.midi - this.lo) / span) * (bottom - top);
      ctx.fillStyle = i === this.selected ? colour.accent : n.flag === "unsure" ? colour.unsure : n.flag === "offscale" ? colour.offscale : colour.note;
      ctx.beginPath();
      ctx.roundRect(x0, y - nh / 2, x1 - x0, nh, Math.min(nh / 2, (x1 - x0) / 2));
      ctx.fill();
    });

    // playhead
    if (this.playhead !== null && this.playhead >= vs && this.playhead <= ve) {
      const x = Math.round(X(this.playhead)) + 0.5;
      ctx.fillStyle = ctx.strokeStyle = colour.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, 4, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
