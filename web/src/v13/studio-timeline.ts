/**
 * Studio multitrack timeline: ruler, waveform clips, video dock, minimap,
 * playhead and the clip/layer editing toolkit (split, join, trim, fade,
 * normalize, stretch, Audacity-style FX, layer move/duplicate, magnetic edge
 * snap, push-or-cut collision resolution and cross-layer moves).
 *
 * Ported from `melody page v1.3/js/app.js` (§Multitrack Timeline, §Studio
 * Actions and §Same-Layer Magnetic Snap / Push / Cut-on-Collide). All app
 * state is accessed through an injected {@link StudioSession}; the module never
 * reads or writes ambient globals.
 */

import type {
  AppPrefs,
  StudioClip,
  StudioLayer,
  StudioProject,
  UiState,
  WaveMode,
} from "./types";

export const BASE_PX_PER_SEC = 44;
export const MIN_LANE_WIDTH_PX = 580;
export const MIN_CLIP_WIDTH_PX = 18;
export const MIN_CLIP_DURATION_SEC = 0.2;
export const MAX_HISTORY = 35;
export const DEFAULT_LAYER_COLOR = "#d4a857";

export const LAYER_COLORS: readonly string[] = [
  "#d4a857",
  "#7fa8d4",
  "#6bc28c",
  "#c688b5",
  "#d6826f",
  "#92a1ba",
];

const SVG_NS = "http://www.w3.org/2000/svg";

export type ClipTransformKind = "trim" | "fade" | "normalize";
export type AudacityEffect = "denoise" | "compress" | "reverse" | "reverb" | "silence";

export interface StudioToastOptions {
  undoable?: boolean;
  variant?: "warn" | "info" | "error";
  channel?: string;
}

export interface StudioUndoPort {
  /** Capture a deep snapshot of the current store without pushing it. */
  snapshot(): unknown;
  /** Push a snapshot (or the current state when omitted) onto the undo stack. */
  push(snapshot?: unknown): void;
}

/** Everything the timeline needs from the host app for one render/action. */
export interface StudioSession {
  project: StudioProject;
  ui: UiState;
  prefs: AppPrefs;
  projectIndex: number;
  projectCount: number;
  undo: StudioUndoPort;
  persistState(): void;
  showToast(message: string, options?: StudioToastOptions): void;
  /** Translation lookup, e.g. `t("studioSplitOk")`. */
  t(key: string): string;
  makeId(prefix: string): string;
  /** Optional hook; when omitted the controller re-renders itself. */
  renderStudio?(): void;
  openTrackSettings?(layerId: string, clipId: string): void;
  openEditLayer?(layerId: string): void;
  openConfirm?(title: string, body: string, onConfirm: () => void): void;
  makeWavePeaks?(seed: number, count: number): number[];
  getElementById?(id: string): HTMLElement | null;
  updateTransportButtons?(): void;
}

export interface StudioDeps {
  getSession(): StudioSession | null;
  /** Viewport width used for the responsive track header. */
  getViewportWidth?(): number;
  /** Document override, primarily for tests. */
  document?: Document;
}

export interface EdgeSnapResult {
  startSec: number;
  snapEdgeSec: number | null;
}

export interface CollisionResult {
  pushed: boolean;
  cut: boolean;
}

export interface MoveClipResult {
  ok: boolean;
  pushed: boolean;
  cut: boolean;
  toLayerName: string;
}

export interface StudioController {
  getPxPerSec(zoomPct?: number): number;
  getTrackHeaderWidth(): number;
  getTimelineTotalSec(project?: StudioProject): number;
  formatSec(sec: number): string;
  renderStudio(): void;
  buildClipWaveformSvg(
    peaks: number[],
    waveMode: WaveMode,
    accentColor: string,
    silenced?: boolean,
  ): SVGSVGElement | null;
  renderPracticeVideoDock(project?: StudioProject): void;
  renderMinimap(project?: StudioProject, totalSec?: number): void;
  updatePlayheadVisual(project?: StudioProject, totalSec?: number): void;
  splitActiveClip(): void;
  joinClipsOnSelectedLayer(): void;
  applyClipTransform(kind: ClipTransformKind): void;
  stretchSelectedClip(factor: number): void;
  applyAudacityEffect(fx: AudacityEffect): void;
  setAllLayersWaveMode(mode: WaveMode): void;
  moveTrackLayer(delta: number): void;
  addTrackLayer(): void;
  duplicateSelectedLayer(): void;
  deleteSelectedLayer(): void;
  deleteSelectedClipOrLayer(forceLayer?: boolean): void;
  applyMagneticEdgeSnap(
    layer: StudioLayer,
    movingClipId: string,
    candidateStart: number,
    movingDur: number,
    pxPerSec: number,
  ): EdgeSnapResult;
  sliceClipAudioData(clip: StudioClip, keepStartRatio: number, keepEndRatio: number): void;
  resolveLayerCollisions(layer: StudioLayer, anchorClipId: string, pushMode?: boolean): CollisionResult;
  moveClipToLayer(
    fromLayerId: string,
    clipId: string,
    toLayerId: string,
    newStartSec?: number,
    skipUndoPush?: boolean,
  ): boolean;
}

export function defaultMakeId(prefix: string): string {
  return `${prefix || "id"}_${Math.random().toString(36).slice(2, 9)}`;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Deterministic pseudo-random waveform used when a clip has no real peaks. */
export function makeWavePeaks(seed: number, count: number): number[] {
  const out: number[] = [];
  let v = seed || 17;
  for (let i = 0; i < (count || 44); i++) {
    v = (v * 9301 + 49297) % 233280;
    out.push(Number((0.2 + (v / 233280) * 0.74).toFixed(2)));
  }
  return out;
}

export function getPxPerSec(zoomPct = 100): number {
  return BASE_PX_PER_SEC * (zoomPct / 100);
}

export function getTrackHeaderWidth(viewportWidth = 1024): number {
  return viewportWidth <= 768 ? 148 : 224;
}

export function getTimelineTotalSec(project: Pick<StudioProject, "layers">): number {
  let maxEnd = 16;
  for (const layer of project.layers || []) {
    for (const clip of layer.clips || []) {
      maxEnd = Math.max(
        maxEnd,
        (Number(clip.startSec) || 0) + (Number(clip.duration) || 2) + 4,
      );
    }
  }
  return Math.ceil(maxEnd);
}

export function formatSec(sec: number): string {
  const s = Math.max(0, Number(sec) || 0);
  const minutes = String(Math.floor(s / 60)).padStart(2, "0");
  const seconds = (s % 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

export function cloneClip(clip: StudioClip): StudioClip {
  return {
    ...clip,
    peaks: Array.isArray(clip.peaks) ? [...clip.peaks] : [],
    synthNotes: Array.isArray(clip.synthNotes) ? [...clip.synthNotes] : null,
  };
}

export function cloneLayer(layer: StudioLayer): StudioLayer {
  return {
    ...layer,
    clips: (layer.clips || []).map(cloneClip),
  };
}

/** Build the compact clip waveform (normal, infrared heatmap or split bands). */
export function buildClipWaveformSvg(
  doc: Document,
  peaks: number[],
  waveMode: WaveMode,
  accentColor: string,
  silenced?: boolean,
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  svg.setAttribute("class", "clip-wave");
  svg.setAttribute("viewBox", "0 0 200 24");
  svg.setAttribute("preserveAspectRatio", "none");

  if (silenced) {
    const line = doc.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", "0");
    line.setAttribute("y1", "12");
    line.setAttribute("x2", "200");
    line.setAttribute("y2", "12");
    line.setAttribute("stroke", "#768096");
    line.setAttribute("stroke-width", "1");
    svg.appendChild(line);
    return svg;
  }

  const bars = Array.isArray(peaks) && peaks.length ? peaks : [0.2];
  const w = 200 / Math.max(1, bars.length);

  bars.forEach((p, i) => {
    const h = Math.max(3, p * 20);
    const x = (i * w + 0.6).toFixed(1);
    const width = Math.max(1.2, w - 1.4).toFixed(1);

    const rect = doc.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", x);

    if (waveMode === "split") {
      rect.setAttribute("y", "2");
      rect.setAttribute("height", (h * 0.45).toFixed(1));

      const lower = doc.createElementNS(SVG_NS, "rect");
      lower.setAttribute("x", x);
      lower.setAttribute("y", "13");
      lower.setAttribute("width", width);
      lower.setAttribute("height", (h * 0.45).toFixed(1));
      lower.setAttribute("rx", "1");
      lower.setAttribute("fill", accentColor);
      lower.setAttribute("opacity", "0.55");
      svg.appendChild(lower);
    } else {
      rect.setAttribute("y", ((24 - h) / 2).toFixed(1));
      rect.setAttribute("height", h.toFixed(1));
    }

    rect.setAttribute("width", width);
    rect.setAttribute("rx", "1");
    rect.setAttribute(
      "fill",
      waveMode === "infrared"
        ? p > 0.72
          ? "#e07a5f"
          : p > 0.45
            ? "#d4a857"
            : "#6c8ebf"
        : accentColor,
    );
    rect.setAttribute("opacity", waveMode === "infrared" ? "0.88" : "0.75");
    svg.appendChild(rect);
  });

  return svg;
}

/** Magnetic snap of the moving clip's edges against every other clip. */
export function applyMagneticEdgeSnap(
  layer: StudioLayer,
  movingClipId: string,
  candidateStart: number,
  movingDur: number,
  pxPerSec: number,
): EdgeSnapResult {
  const snapSec = Math.max(0.28, 16 / Math.max(20, pxPerSec || BASE_PX_PER_SEC));
  let bestStart = candidateStart;
  let bestDiff = snapSec + 0.001;
  let snapEdgeSec: number | null = null;

  for (const other of layer.clips || []) {
    if (other.id === movingClipId) continue;
    const oStart = Number(other.startSec) || 0;
    const oEnd = Number((oStart + (Number(other.duration) || 2)).toFixed(2));

    // Snap the moving clip's LEFT edge flush against the other's RIGHT edge.
    const diffLeftToOtherEnd = Math.abs(candidateStart - oEnd);
    if (diffLeftToOtherEnd < bestDiff) {
      bestDiff = diffLeftToOtherEnd;
      bestStart = oEnd;
      snapEdgeSec = oEnd;
    }

    // Snap the moving clip's RIGHT edge flush against the other's LEFT edge.
    const candForRightFlush = Number((oStart - movingDur).toFixed(2));
    if (candForRightFlush >= 0) {
      const diffRightToOtherStart = Math.abs(candidateStart + movingDur - oStart);
      if (diffRightToOtherStart < bestDiff) {
        bestDiff = diffRightToOtherStart;
        bestStart = candForRightFlush;
        snapEdgeSec = oStart;
      }
    }
  }

  return { startSec: Number(Math.max(0, bestStart).toFixed(2)), snapEdgeSec };
}

/** Trim the cached peaks/synth notes of a clip to the kept [r0, r1] range. */
export function sliceClipAudioData(
  clip: StudioClip,
  keepStartRatio: number,
  keepEndRatio: number,
): void {
  const r0 = Math.max(0, Math.min(1, keepStartRatio));
  const r1 = Math.max(r0, Math.min(1, keepEndRatio));

  if (Array.isArray(clip.peaks) && clip.peaks.length > 4) {
    const i0 = Math.floor(r0 * clip.peaks.length);
    const i1 = Math.max(i0 + 4, Math.ceil(r1 * clip.peaks.length));
    clip.peaks = clip.peaks.slice(i0, i1);
  }
  if (Array.isArray(clip.synthNotes) && clip.synthNotes.length > 1) {
    const n0 = Math.floor(r0 * clip.synthNotes.length);
    const n1 = Math.max(n0 + 1, Math.ceil(r1 * clip.synthNotes.length));
    clip.synthNotes = clip.synthNotes.slice(n0, n1);
  }
}

/**
 * Resolve overlaps between the anchor clip and its layer-mates.
 * Push mode slides intruders aside; cut mode trims/splits their audio.
 */
export function resolveLayerCollisions(
  layer: StudioLayer,
  anchorClipId: string,
  pushMode: boolean,
  makeId: (prefix: string) => string = defaultMakeId,
): CollisionResult {
  if (!layer || !Array.isArray(layer.clips) || layer.clips.length < 2) {
    return { pushed: false, cut: false };
  }

  const anchor = layer.clips.find((c) => c.id === anchorClipId);
  if (!anchor) return { pushed: false, cut: false };

  const aStart = Number(anchor.startSec) || 0;
  const aDur = Math.max(MIN_CLIP_DURATION_SEC, Number(anchor.duration) || 2);
  const aEnd = Number((aStart + aDur).toFixed(2));
  const aMid = aStart + aDur / 2;

  if (pushMode) {
    // MODE 1 (Push & Snap ON): slide collided clips aside, never overlapping.
    let pushed = false;
    const others = layer.clips
      .filter((c) => c.id !== anchor.id)
      .sort((x, y) => (Number(x.startSec) || 0) - (Number(y.startSec) || 0));

    for (const other of others) {
      const oStart = Number(other.startSec) || 0;
      const oDur = Math.max(MIN_CLIP_DURATION_SEC, Number(other.duration) || 2);
      const oEnd = oStart + oDur;
      const overlap = Math.min(aEnd, oEnd) - Math.max(aStart, oStart);
      if (overlap > 0.02) {
        pushed = true;
        const oMid = oStart + oDur / 2;
        if (oMid < aMid && aStart - oDur >= 0) {
          other.startSec = Number((aStart - oDur).toFixed(2));
        } else {
          other.startSec = Number(aEnd.toFixed(2));
        }
      }
    }

    // Cascade-resolve any chain collisions left-to-right, keeping the anchor pinned.
    layer.clips.sort((x, y) => {
      const diff = (Number(x.startSec) || 0) - (Number(y.startSec) || 0);
      if (Math.abs(diff) > 0.01) return diff;
      return x.id === anchor.id ? -1 : y.id === anchor.id ? 1 : 0;
    });

    for (let i = 1; i < layer.clips.length; i++) {
      const prev = layer.clips[i - 1];
      const cur = layer.clips[i];
      const prevEnd = Number(
        ((Number(prev.startSec) || 0) + (Number(prev.duration) || 2)).toFixed(2),
      );
      if ((Number(cur.startSec) || 0) < prevEnd - 0.01) {
        cur.startSec = prevEnd;
        pushed = true;
      }
    }

    return { pushed, cut: false };
  }

  // MODE 2 (Manual Drag + Cut-on-Collide): cut away overlapped audio sections.
  let cut = false;
  const nextClips: StudioClip[] = [anchor];

  for (const other of layer.clips) {
    if (other.id === anchor.id) continue;

    const oStart = Number(other.startSec) || 0;
    const oDur = Math.max(MIN_CLIP_DURATION_SEC, Number(other.duration) || 2);
    const oEnd = Number((oStart + oDur).toFixed(2));
    const overlap = Math.min(aEnd, oEnd) - Math.max(aStart, oStart);

    if (overlap <= 0.02) {
      nextClips.push(other);
      continue;
    }
    cut = true;

    // Case 1: completely swallowed by the anchor -> cut completely.
    if (aStart <= oStart + 0.05 && aEnd >= oEnd - 0.05) {
      continue;
    }

    // Case 2: anchor drops into the middle -> keep left + right remainders.
    if (oStart < aStart - 0.08 && oEnd > aEnd + 0.08) {
      const leftDur = Number((aStart - oStart).toFixed(2));
      const rightDur = Number((oEnd - aEnd).toFixed(2));

      if (leftDur >= 0.25) {
        const leftPart = cloneClip(other);
        leftPart.duration = leftDur;
        sliceClipAudioData(leftPart, 0, leftDur / oDur);
        nextClips.push(leftPart);
      }
      if (rightDur >= 0.25) {
        const rightPart = cloneClip(other);
        rightPart.id = makeId("clp");
        rightPart.name = `${other.name} (2)`;
        rightPart.startSec = aEnd;
        rightPart.duration = rightDur;
        rightPart.trimStart = Number(((other.trimStart || 0) + (aEnd - oStart)).toFixed(2));
        sliceClipAudioData(rightPart, (aEnd - oStart) / oDur, 1);
        nextClips.push(rightPart);
      }
      continue;
    }

    // Case 3: anchor cuts off the tail (right side) of the other clip.
    if (oStart < aStart && oEnd > aStart) {
      const newDur = Number((aStart - oStart).toFixed(2));
      if (newDur >= 0.25) {
        sliceClipAudioData(other, 0, newDur / oDur);
        other.duration = newDur;
        nextClips.push(other);
      }
      continue;
    }

    // Case 4: anchor cuts off the head (left side) of the other clip.
    if (aStart <= oStart + 0.05 && aEnd < oEnd) {
      const cutAmt = aEnd - oStart;
      const newDur = Number((oEnd - aEnd).toFixed(2));
      if (newDur >= 0.25) {
        sliceClipAudioData(other, cutAmt / oDur, 1);
        other.startSec = aEnd;
        other.duration = newDur;
        other.trimStart = Number(((other.trimStart || 0) + cutAmt).toFixed(2));
        nextClips.push(other);
      }
    }
  }

  layer.clips = nextClips.sort(
    (x, y) => (Number(x.startSec) || 0) - (Number(y.startSec) || 0),
  );
  return { pushed: false, cut };
}

/** Move a clip between layers, resolving collisions on the destination. */
export function moveClipToLayer(
  project: StudioProject,
  fromLayerId: string,
  clipId: string,
  toLayerId: string,
  newStartSec?: number,
  pushMode = true,
  makeId: (prefix: string) => string = defaultMakeId,
): MoveClipResult {
  const fromLayer = project.layers.find((l) => l.id === fromLayerId);
  const toLayer = project.layers.find((l) => l.id === toLayerId);
  if (!fromLayer || !toLayer || fromLayer.id === toLayer.id) {
    return { ok: false, pushed: false, cut: false, toLayerName: toLayer?.name ?? "" };
  }

  const clipIdx = (fromLayer.clips || []).findIndex((c) => c.id === clipId);
  if (clipIdx < 0) {
    return { ok: false, pushed: false, cut: false, toLayerName: toLayer.name };
  }

  const [movedClip] = fromLayer.clips.splice(clipIdx, 1);
  if (movedClip && typeof newStartSec === "number") {
    movedClip.startSec = Math.max(0, Number(newStartSec.toFixed(2)));
  }
  if (!movedClip) {
    return { ok: false, pushed: false, cut: false, toLayerName: toLayer.name };
  }

  toLayer.clips = toLayer.clips || [];
  toLayer.clips.push(movedClip);

  const collision = resolveLayerCollisions(toLayer, movedClip.id, pushMode, makeId);
  return {
    ok: true,
    pushed: collision.pushed,
    cut: collision.cut,
    toLayerName: toLayer.name,
  };
}

export function createStudioController(deps: StudioDeps): StudioController {
  const doc: Document | null =
    deps.document ?? (typeof document === "undefined" ? null : document);

  const byId = (session: StudioSession | null, id: string): HTMLElement | null => {
    if (session?.getElementById) return session.getElementById(id);
    return doc ? doc.getElementById(id) : null;
  };

  const viewportWidth = (): number =>
    deps.getViewportWidth?.() ??
    (doc ? doc.documentElement.clientWidth : 1024);

  const pushModeOf = (session: StudioSession): boolean =>
    session.prefs.sameLayerPushSnap !== false;

  const requireSession = (): StudioSession | null => deps.getSession();

  const selectedLayerAndClip = (
    session: StudioSession,
  ): { layer: StudioLayer | null; clip: StudioClip | null } => {
    const layer =
      session.project.layers.find((l) => l.id === session.ui.selectedLayerId) ??
      session.project.layers[0] ??
      null;
    if (!layer) return { layer: null, clip: null };
    const clips = layer.clips || [];
    const clip = clips.find((c) => c.id === session.ui.selectedClipId) ?? clips[0] ?? null;
    return { layer, clip };
  };

  const rerender = (session: StudioSession): void => {
    if (session.renderStudio) session.renderStudio();
    else render();
  };

  const toggleClass = (el: Element | null, cls: string, on: boolean): void => {
    if (el) el.classList.toggle(cls, on);
  };

  function pxPerSecOf(session: StudioSession): number {
    return getPxPerSec(session.ui.zoomPct);
  }

  function headerWidth(): number {
    return getTrackHeaderWidth(viewportWidth());
  }

  function renderStudio(): void {
    const session = requireSession();
    if (!session) return;

    const project = session.project;
    const ui = session.ui;

    if (!ui.selectedLayerId && project.layers.length) {
      ui.selectedLayerId = project.layers[0].id;
    }

    // Cassette deck header metadata.
    const titleEl = byId(session, "cassetteSongTitle");
    if (titleEl) titleEl.textContent = project.title;
    const indexPill = byId(session, "cassetteIndexPill");
    if (indexPill) indexPill.textContent = `${session.projectIndex + 1} / ${session.projectCount}`;

    // Sync primary controls.
    const bpmInput = byId(session, "studioBpmInput") as HTMLInputElement | null;
    if (bpmInput && doc && doc.activeElement !== bpmInput) {
      bpmInput.value = String(project.bpm || 108);
    }
    const keySelect = byId(session, "studioKeySelect") as HTMLSelectElement | null;
    if (keySelect) keySelect.value = project.musicalKey || "phin_pentatonic";
    const instSelect = byId(session, "studioInstSelect") as HTMLSelectElement | null;
    if (instSelect) instSelect.value = project.instrument || "phin";

    // Compact status strip / active-layer badges.
    const activeLayer =
      project.layers.find((l) => l.id === ui.selectedLayerId) ?? project.layers[0] ?? null;
    const activeWaveMode: WaveMode = activeLayer?.waveMode ?? "wave";
    const nameBadge = byId(session, "activeLayerNameBadge");
    if (nameBadge && activeLayer) {
      nameBadge.textContent = `${activeLayer.name} (${(activeLayer.clips || []).length})`;
    }
    const metaBadge = byId(session, "activeStudioMetaBadge");
    if (metaBadge) {
      const collLabel = pushModeOf(session) ? session.t("collModePush") : session.t("collModeCut");
      const edge = ui.clipEdgeMode === "stretch" ? "Stretch" : "Trim";
      metaBadge.textContent = `${collLabel} · ${edge} · ${ui.timelineUnit.toUpperCase()} · ${ui.zoomPct}%`;
    }
    const cornerUnit = byId(session, "timelineUnitCorner");
    if (cornerUnit) cornerUnit.textContent = ui.timelineUnit.toUpperCase();

    toggleClass(byId(session, "btnEdgeTrim"), "btn-active", ui.clipEdgeMode === "trim");
    toggleClass(byId(session, "btnEdgeStretch"), "btn-active", ui.clipEdgeMode === "stretch");

    const gridBtn = byId(session, "btnToggleGrid");
    if (gridBtn) {
      gridBtn.classList.toggle("btn-active", ui.dawGrid);
      gridBtn.textContent = ui.dawGrid ? session.t("btnGridOn") : session.t("btnGridOff");
    }

    if (doc) {
      doc.querySelectorAll<HTMLElement>("[data-tl-unit]").forEach((btn) => {
        btn.classList.toggle("btn-active", btn.dataset.tlUnit === ui.timelineUnit);
      });
      doc.querySelectorAll<HTMLElement>("[data-wave-mode]").forEach((btn) => {
        btn.classList.toggle("btn-active", btn.dataset.waveMode === activeWaveMode);
      });
    }

    toggleClass(byId(session, "studioEqDrawer"), "hidden", !ui.showEq);
    toggleClass(byId(session, "btnStudioEq"), "btn-active", ui.showEq);

    renderPracticeVideoDock(project);

    const totalSec = getTimelineTotalSec(project);
    const pxPerSec = pxPerSecOf(session);
    const headerW = headerWidth();
    const laneWidthPx = Math.max(MIN_LANE_WIDTH_PX, Math.round(totalSec * pxPerSec));

    const grid = byId(session, "studioTimelineGrid");
    if (grid) grid.style.minWidth = `${headerW + laneWidthPx}px`;

    renderRuler(session, totalSec, pxPerSec, laneWidthPx);
    renderTracks(session, totalSec, pxPerSec, laneWidthPx);
    updatePlayheadVisual(project, totalSec);
    renderMinimap(project, totalSec);
    session.updateTransportButtons?.();
  }

  function renderRuler(
    session: StudioSession,
    totalSec: number,
    pxPerSec: number,
    laneWidthPx: number,
  ): void {
    const ruler = byId(session, "timelineRuler");
    if (!ruler) return;

    ruler.style.width = `${laneWidthPx}px`;
    const ui = session.ui;
    const step =
      ui.timelineUnit === "bars" ? 240 / Math.max(40, session.project.bpm || 108) : 2;
    let barNum = 1;
    let ticksHtml = "";

    for (let s = 0; s <= totalSec; s += step) {
      const label =
        ui.timelineUnit === "bars"
          ? `Bar ${barNum++}`
          : ui.timelineUnit === "min"
            ? `${(s / 60).toFixed(2)}m`
            : `${Math.round(s)}s`;
      ticksHtml += `<div class="ruler-tick" style="left:${Math.round(s * pxPerSec)}px">${label}</div>`;
    }

    ruler.innerHTML = ticksHtml;
    ruler.style.cursor = "pointer";

    // Ruler scrub: click/drag anywhere on the ruler to move the playhead.
    const scrubTo = (clientX: number): void => {
      const rect = ruler.getBoundingClientRect();
      const sec = Math.max(0, Math.min(totalSec, (clientX - rect.left) / pxPerSec));
      ui.playheadSec = sec;
      updatePlayheadVisual(session.project, totalSec);
      const vid = byId(session, "studioVideoFrame")?.querySelector("video");
      if (vid && Number.isFinite(sec)) {
        try {
          vid.currentTime = sec;
        } catch {
          /* video not ready */
        }
      }
    };
    // Hover time guide hairline & timecode badge across the timeline grid.
    const grid = byId(session, "studioTimelineGrid");
    const hoverGuide = byId(session, "hoverTimeGuide");
    const hoverBadge = byId(session, "hoverTimeBadge");
    if (grid && hoverGuide) {
      const headerW = getTrackHeaderWidth(viewportWidth());
      grid.onpointermove = (ev: PointerEvent) => {
        const rect = grid.getBoundingClientRect();
        const relX = ev.clientX - rect.left - headerW;
        if (relX < 0 || relX > laneWidthPx) {
          hoverGuide.classList.add("hidden");
          return;
        }
        const sec = Math.max(0, Math.min(totalSec, relX / pxPerSec));
        hoverGuide.classList.remove("hidden");
        hoverGuide.style.left = `${Math.round(headerW + relX)}px`;
        if (hoverBadge) hoverBadge.textContent = formatSec(sec);
      };
      grid.onpointerleave = () => {
        hoverGuide.classList.add("hidden");
      };
    }
    ruler.onpointerdown = (ev: PointerEvent) => {
      ruler.setPointerCapture?.(ev.pointerId);
      scrubTo(ev.clientX);
      const onMove = (e: PointerEvent) => scrubTo(e.clientX);
      const onUp = () => {
        ruler.removeEventListener("pointermove", onMove);
        ruler.removeEventListener("pointerup", onUp);
        session.persistState();
      };
      ruler.addEventListener("pointermove", onMove);
      ruler.addEventListener("pointerup", onUp);
    };
  }

  function renderTracks(
    session: StudioSession,
    totalSec: number,
    pxPerSec: number,
    laneWidthPx: number,
  ): void {
    const wrap = byId(session, "studioTracksList");
    if (!wrap || !doc) return;

    const project = session.project;
    const ui = session.ui;
    const snapGuide = byId(session, "magneticSnapGuide");
    const headerW = headerWidth();
    const pushMode = pushModeOf(session);

    wrap.innerHTML = "";

    project.layers.forEach((layer, layerIdx) => {
      const row = doc.createElement("div");
      row.className = `track-row${layer.id === ui.selectedLayerId ? " selected" : ""}`;

      const header = doc.createElement("div");
      header.className = "track-header";
      header.draggable = true;
      header.addEventListener("dragstart", () => {
        ui.dragTrackIdx = layerIdx;
      });
      header.addEventListener("dragover", (e) => {
        e.preventDefault();
        row.classList.add("drag-target");
      });
      header.addEventListener("dragleave", () => row.classList.remove("drag-target"));
      header.addEventListener("drop", (e) => {
        e.preventDefault();
        row.classList.remove("drag-target");
        if (ui.dragTrackIdx !== null && ui.dragTrackIdx !== layerIdx) {
          session.undo.push();
          const [moved] = project.layers.splice(ui.dragTrackIdx, 1);
          if (moved) project.layers.splice(layerIdx, 0, moved);
          ui.dragTrackIdx = null;
          session.persistState();
          rerender(session);
          session.showToast(session.t("toastLayerMoved"), { undoable: true });
        }
      });

      const topRow = doc.createElement("div");
      topRow.className = "track-title-row";

      const dot = doc.createElement("span");
      dot.className = "track-color-dot";
      dot.style.background = layer.color || DEFAULT_LAYER_COLOR;

      const selectBtn = doc.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "track-select-btn";
      selectBtn.textContent = layer.name;
      selectBtn.addEventListener("click", () => {
        ui.selectedLayerId = layer.id;
        ui.selectedClipId = layer.clips[0] ? layer.clips[0].id : null;
        rerender(session);
      });

      const channelTag = doc.createElement("span");
      channelTag.className = "track-meta-tag";
      channelTag.textContent = (layer.channelMode || "stereo").toUpperCase().slice(0, 4);

      topRow.appendChild(dot);
      topRow.appendChild(selectBtn);
      topRow.appendChild(channelTag);
      header.appendChild(topRow);

      const controls = doc.createElement("div");
      controls.className = "track-controls";

      const muteBtn = doc.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = `mini-toggle${layer.muted ? " active-mute" : ""}`;
      muteBtn.textContent = "M";
      muteBtn.addEventListener("click", () => {
        layer.muted = !layer.muted;
        session.persistState();
        rerender(session);
      });

      const soloBtn = doc.createElement("button");
      soloBtn.type = "button";
      soloBtn.className = `mini-toggle${layer.solo ? " active-solo" : ""}`;
      soloBtn.textContent = "S";
      soloBtn.addEventListener("click", () => {
        layer.solo = !layer.solo;
        session.persistState();
        rerender(session);
      });

      const editBtn = doc.createElement("button");
      editBtn.type = "button";
      editBtn.className = "mini-toggle";
      editBtn.textContent = "✎";
      editBtn.setAttribute("aria-label", `${session.t("btnEditLayerTop")}: ${layer.name}`);
      editBtn.setAttribute("title", `${session.t("btnEditLayerTop")}: ${layer.name}`);
      editBtn.addEventListener("click", () => session.openEditLayer?.(layer.id));

      const delBtn = doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "mini-toggle";
      delBtn.textContent = "✕";
      delBtn.setAttribute("aria-label", `${session.t("btnDelLayer")}: ${layer.name}`);
      delBtn.setAttribute("title", `${session.t("btnDelLayer")}: ${layer.name}`);
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        ui.selectedLayerId = layer.id;
        deleteSelectedLayer();
      });

      const volRange = doc.createElement("input");
      volRange.type = "range";
      volRange.className = "track-vol";
      volRange.min = "0";
      volRange.max = "1";
      volRange.step = "0.05";
      volRange.value = String(layer.volume != null ? layer.volume : 0.85);
      volRange.setAttribute("aria-label", `${layer.name} volume`);
      volRange.addEventListener("input", () => {
        layer.volume = Number(volRange.value);
        session.persistState();
      });

      controls.appendChild(muteBtn);
      controls.appendChild(soloBtn);
      controls.appendChild(editBtn);
      controls.appendChild(delBtn);
      controls.appendChild(volRange);
      header.appendChild(controls);

      if (layer.missingMedia) {
        const warn = doc.createElement("div");
        warn.className = "missing-audio-banner";
        warn.innerHTML = `<span>⚠ ${escapeHtml(session.t("missingAudioWarn"))}</span>`;
        const relinkBtn = doc.createElement("button");
        relinkBtn.type = "button";
        relinkBtn.textContent = session.t("studioRelinkBtn");
        relinkBtn.addEventListener("click", () => {
          ui.relinkLayerId = layer.id;
          const input = byId(session, "relinkAudioInput") as HTMLInputElement | null;
          if (input) {
            input.value = "";
            input.click();
          }
        });
        warn.appendChild(relinkBtn);
        header.appendChild(warn);
      }

      const lane = doc.createElement("div");
      lane.className = `track-lane${ui.dawGrid ? " grid-on" : ""}`;
      lane.style.width = `${laneWidthPx}px`;
      lane.dataset.layerId = layer.id;

      if (!layer.clips || !layer.clips.length) {
        const hint = doc.createElement("span");
        hint.style.cssText =
          "position:absolute;left:14px;top:24px;font-size:12px;color:var(--text-3);pointer-events:none;";
        hint.textContent = session.t("studioEmptyTimeline");
        lane.appendChild(hint);
      }

      (layer.clips || []).forEach((clip) => {
        const clipLeftPx = Math.round((Number(clip.startSec) || 0) * pxPerSec);
        const clipWidthPx = Math.max(
          MIN_CLIP_WIDTH_PX,
          Math.round((Number(clip.duration) || 2) * pxPerSec),
        );

        const el = doc.createElement("div");
        el.className = `clip-block${clip.id === ui.selectedClipId ? " selected" : ""}`;
        el.style.position = "absolute";
        el.style.left = `${clipLeftPx}px`;
        el.style.width = `${clipWidthPx}px`;
        el.style.borderLeft = `3px solid ${layer.color || DEFAULT_LAYER_COLOR}`;
        el.dataset.clipId = clip.id;
        el.dataset.layerId = layer.id;

        const leftHandle = doc.createElement("div");
        leftHandle.className = "clip-resize-handle left";
        const rightHandle = doc.createElement("div");
        rightHandle.className = "clip-resize-handle right";

        const head = doc.createElement("div");
        head.className = "clip-head";
        const fxTag = clip.fxTag ? ` · ${clip.fxTag}` : "";
        const tagHtml = clip.tag ? `<span class="clip-tag-pill">${escapeHtml(clip.tag)}</span>` : "";

        const titleWrap = doc.createElement("span");
        titleWrap.className = "clip-title-wrap";
        titleWrap.innerHTML = `${tagHtml}<span>${escapeHtml(clip.name)}${escapeHtml(fxTag)}</span>`;

        const rightWrap = doc.createElement("span");
        rightWrap.className = "clip-head-right";
        const timeSpan = doc.createElement("span");
        timeSpan.className = "clip-time";
        timeSpan.textContent = `${Number(clip.startSec).toFixed(1)}s · ${Number(clip.duration).toFixed(1)}s`;

        const gearBtn = doc.createElement("button");
        gearBtn.type = "button";
        gearBtn.className = "clip-gear-btn";
        gearBtn.textContent = "⚙";
        gearBtn.setAttribute("aria-label", `${session.t("btnTrackSettings")}: ${clip.name}`);
        gearBtn.setAttribute("title", session.t("btnTrackSettings"));
        gearBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
        gearBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          session.openTrackSettings?.(layer.id, clip.id);
        });

        rightWrap.appendChild(timeSpan);
        rightWrap.appendChild(gearBtn);
        head.appendChild(titleWrap);
        head.appendChild(rightWrap);

        const wave = buildClipWaveformSvg(
          doc,
          clip.peaks || makeWavePeaks(7, 36),
          layer.waveMode || "wave",
          layer.color || DEFAULT_LAYER_COLOR,
          clip.silenced,
        );

        el.appendChild(leftHandle);
        el.appendChild(rightHandle);
        el.appendChild(head);
        el.appendChild(wave);

        // Double-click opens Track Settings & cross-layer move.
        el.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          session.openTrackSettings?.(layer.id, clip.id);
        });

        // Edge resize: trim or stretch.
        const bindResize = (handle: HTMLElement, side: "left" | "right"): void => {
          handle.addEventListener("pointerdown", (ev) => {
            ev.stopPropagation();
            ui.selectedLayerId = layer.id;
            ui.selectedClipId = clip.id;
            session.undo.push();

            const startX = ev.clientX;
            const origStart = Number(clip.startSec) || 0;
            const origDur = Number(clip.duration) || 2;
            try {
              handle.setPointerCapture(ev.pointerId);
            } catch {
              /* best-effort */
            }

            const onMove = (mEv: PointerEvent): void => {
              const dt = (mEv.clientX - startX) / pxPerSec;
              if (side === "right") {
                clip.duration = Math.max(0.5, Number((origDur + dt).toFixed(2)));
                if (ui.clipEdgeMode === "stretch") {
                  clip.stretchRate = Number((origDur / clip.duration).toFixed(2));
                }
              } else {
                const newStart = Math.max(
                  0,
                  Math.min(origStart + origDur - 0.5, origStart + dt),
                );
                clip.duration = Number((origDur - (newStart - origStart)).toFixed(2));
                clip.startSec = Number(newStart.toFixed(2));
              }
              el.style.left = `${Math.round(clip.startSec * pxPerSec)}px`;
              el.style.width = `${Math.max(MIN_CLIP_WIDTH_PX, Math.round(clip.duration * pxPerSec))}px`;
              timeSpan.textContent = `${clip.startSec.toFixed(1)}s · ${clip.duration.toFixed(1)}s`;
            };

            const onUp = (): void => {
              handle.removeEventListener("pointermove", onMove);
              handle.removeEventListener("pointerup", onUp);
              resolveLayerCollisions(layer, clip.id, pushMode);
              session.persistState();
              rerender(session);
            };

            handle.addEventListener("pointermove", onMove);
            handle.addEventListener("pointerup", onUp);
          });
        };
        bindResize(leftHandle, "left");
        bindResize(rightHandle, "right");

        // Absolute clip dragging + magnetic snap + cross-layer drop + push/cut.
        el.addEventListener("pointerdown", (ev) => {
          const target = ev.target as HTMLElement | null;
          if (
            target &&
            (target.classList.contains("clip-resize-handle") ||
              target.closest(".clip-gear-btn"))
          ) {
            return;
          }
          ev.stopPropagation();

          ui.selectedLayerId = layer.id;
          ui.selectedClipId = clip.id;

          const startX = ev.clientX;
          const startY = ev.clientY;
          const origStart = Number(clip.startSec) || 0;
          const preDragSnapshot = session.undo.snapshot();
          let moved = false;
          let snappedEdgeSec: number | null = null;
          let hoverTargetLayerId = layer.id;
          el.classList.add("dragging");
          try {
            el.setPointerCapture(ev.pointerId);
          } catch {
            /* best-effort */
          }

          const clearDropHighlights = (): void => {
            if (doc) {
              doc
                .querySelectorAll<HTMLElement>(".track-lane.clip-drop-target")
                .forEach((ln) => ln.classList.remove("clip-drop-target"));
            }
            if (snapGuide) snapGuide.classList.add("hidden");
            el.classList.remove("snapped");
          };

          const onMove = (mEv: PointerEvent): void => {
            const dx = mEv.clientX - startX;
            const dy = mEv.clientY - startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 6) moved = true;
            let newSec = Math.max(0, Number((origStart + dx / pxPerSec).toFixed(2)));

            // Detect the vertical cross-layer target lane.
            clearDropHighlights();
            hoverTargetLayerId = layer.id;
            if (doc) {
              doc.querySelectorAll<HTMLElement>(".track-lane[data-layer-id]").forEach((ln) => {
                const r = ln.getBoundingClientRect();
                if (mEv.clientY >= r.top && mEv.clientY <= r.bottom) {
                  hoverTargetLayerId = ln.dataset.layerId ?? layer.id;
                  if (hoverTargetLayerId !== layer.id) ln.classList.add("clip-drop-target");
                }
              });
            }

            // Magnetic edge snap (only while Push & Snap mode is ON).
            snappedEdgeSec = null;
            if (pushMode) {
              const snapLayer =
                project.layers.find((l) => l.id === hoverTargetLayerId) ?? layer;
              const snapRes = applyMagneticEdgeSnap(
                snapLayer,
                clip.id,
                newSec,
                Number(clip.duration) || 2,
                pxPerSec,
              );
              newSec = snapRes.startSec;
              snappedEdgeSec = snapRes.snapEdgeSec;
              if (snappedEdgeSec !== null && snapGuide) {
                snapGuide.classList.remove("hidden");
                snapGuide.style.left = `${headerW + Math.round(snappedEdgeSec * pxPerSec)}px`;
                el.classList.add("snapped");
              }
            }

            clip.startSec = newSec;
            el.style.left = `${Math.round(newSec * pxPerSec)}px`;
            timeSpan.textContent = `${newSec.toFixed(1)}s · ${Number(clip.duration).toFixed(1)}s`;
            el.style.transform =
              hoverTargetLayerId !== layer.id
                ? `translateY(${Math.max(-220, Math.min(220, dy))}px)`
                : "";
          };

          const onUp = (): void => {
            clearDropHighlights();
            el.classList.remove("dragging");
            el.style.transform = "";
            el.removeEventListener("pointermove", onMove);
            el.removeEventListener("pointerup", onUp);

            if (hoverTargetLayerId && hoverTargetLayerId !== layer.id) {
              session.undo.push(preDragSnapshot);
              moveClipToLayerAction(
                layer.id,
                clip.id,
                hoverTargetLayerId,
                clip.startSec,
                true,
              );
            } else if (moved) {
              session.undo.push(preDragSnapshot);
              const coll = resolveLayerCollisions(layer, clip.id, pushMode);
              session.persistState();
              rerender(session);
              if (coll.cut) {
                session.showToast(session.t("toastTrackCut"), {
                  undoable: true,
                  channel: "coll",
                });
              } else if (coll.pushed) {
                session.showToast(session.t("toastTrackPushed"), {
                  undoable: true,
                  channel: "coll",
                });
              } else if (snappedEdgeSec !== null) {
                session.showToast(session.t("toastTrackSnapped"), { channel: "coll" });
              }
            } else {
              rerender(session);
            }
          };

          el.addEventListener("pointermove", onMove);
          el.addEventListener("pointerup", onUp);
        });

        lane.appendChild(el);
      });

      row.appendChild(header);
      row.appendChild(lane);
      wrap.appendChild(row);
    });
  }

  function renderPracticeVideoDock(projectArg?: StudioProject): void {
    const session = requireSession();
    const project = projectArg ?? session?.project;
    if (!session || !project) return;

    const dock = byId(session, "studioVideoDock");
    if (!dock) return;

    const refVideo = project.refVideo;
    if (!refVideo || project.videoHidden) {
      dock.classList.add("hidden");
      return;
    }
    dock.classList.remove("hidden");

    const titleEl = byId(session, "studioVideoTitle");
    if (titleEl) titleEl.textContent = refVideo.title || session.t("upOpenRefVideo");

    const metaEl = byId(session, "studioVideoMeta");
    if (metaEl) {
      metaEl.textContent =
        refVideo.type === "link"
          ? `${refVideo.platform} · ${refVideo.startSec ?? 0}s – ${refVideo.endSec || 30}s`
          : session.t("upVideoNote");
    }

    const frameEl = byId(session, "studioVideoFrame");
    const key =
      (refVideo.type === "link" ? refVideo.embedUrl || refVideo.url : refVideo.objectUrl) || "";
    if (frameEl && frameEl.dataset.renderedUrl !== key) {
      frameEl.dataset.renderedUrl = key;
      if (refVideo.type === "local" && refVideo.objectUrl) {
        frameEl.innerHTML = `<video src="${escapeHtml(refVideo.objectUrl)}" controls playsinline></video>`;
      } else if (refVideo.type === "link" && refVideo.embedUrl) {
        frameEl.innerHTML = `<iframe src="${escapeHtml(refVideo.embedUrl)}" title="${escapeHtml(
          refVideo.title,
        )}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
      } else {
        const url = refVideo.type === "link" ? refVideo.url : "";
        frameEl.innerHTML = `<div style="padding:14px;font-size:12.5px;color:var(--text-2)">${escapeHtml(
          url,
        )}</div>`;
      }
    }
  }

  function renderMinimap(projectArg?: StudioProject, totalSecArg?: number): void {
    const session = requireSession();
    const project = projectArg ?? session?.project;
    if (!session || !project) return;

    const track = byId(session, "studioMinimapTrack");
    if (!track) return;

    const totalSec = totalSecArg || getTimelineTotalSec(project);
    let html = "";

    for (const layer of project.layers || []) {
      for (const clip of layer.clips || []) {
        const leftPct = Math.min(98, ((Number(clip.startSec) || 0) / totalSec) * 100);
        const widthPct = Math.max(
          2,
          Math.min(100 - leftPct, ((Number(clip.duration) || 2) / totalSec) * 100),
        );
        html += `<div class="minimap-clip" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%"></div>`;
      }
    }

    html += `<div id="minimapPlayhead" class="minimap-playhead" style="left:${Math.min(
      100,
      (session.ui.playheadSec / totalSec) * 100,
    ).toFixed(2)}%"></div>`;

    track.innerHTML = html;
    track.style.cursor = "pointer";

    // Minimap scrub: jump the playhead proportionally along the whole song.
    track.onpointerdown = (ev: PointerEvent) => {
      const scrubTo = (clientX: number): void => {
        const rect = track.getBoundingClientRect();
        const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
        session.ui.playheadSec = pct * totalSec;
        updatePlayheadVisual(session.project, totalSec);
      };
      track.setPointerCapture?.(ev.pointerId);
      scrubTo(ev.clientX);
      const onMove = (e: PointerEvent) => scrubTo(e.clientX);
      const onUp = () => {
        track.removeEventListener("pointermove", onMove);
        track.removeEventListener("pointerup", onUp);
        session.persistState();
      };
      track.addEventListener("pointermove", onMove);
      track.addEventListener("pointerup", onUp);
    };
  }

  function updatePlayheadVisual(projectArg?: StudioProject, totalSecArg?: number): void {
    const session = requireSession();
    const project = projectArg ?? session?.project;
    if (!session || !project) return;

    const totalSec = totalSecArg || getTimelineTotalSec(project);
    const ui = session.ui;
    const px = headerWidth() + Math.round(ui.playheadSec * pxPerSecOf(session));

    const playheadEl = byId(session, "timelinePlayhead");
    if (playheadEl) playheadEl.style.left = `${px}px`;

    const timecode = byId(session, "studioTimecode");
    if (timecode) timecode.textContent = formatSec(ui.playheadSec);

    const minimapPlayhead = byId(session, "minimapPlayhead");
    if (minimapPlayhead) {
      minimapPlayhead.style.left = `${Math.min(100, (ui.playheadSec / totalSec) * 100).toFixed(2)}%`;
    }
  }

  function splitActiveClip(): void {
    const session = requireSession();
    if (!session) return;
    const { layer } = selectedLayerAndClip(session);
    if (!layer || !layer.clips.length) return;

    const ui = session.ui;
    let clipIdx = layer.clips.findIndex(
      (c) =>
        ui.playheadSec > c.startSec + 0.15 &&
        ui.playheadSec < c.startSec + c.duration - 0.15,
    );
    let splitAt = ui.playheadSec;

    if (clipIdx === -1) {
      clipIdx = layer.clips.findIndex((c) => c.id === ui.selectedClipId);
      if (clipIdx === -1) clipIdx = 0;
      const target = layer.clips[clipIdx];
      if (!target) return;
      if (target.duration < 0.8) {
        session.showToast(session.t("studioSplitErr"), { variant: "warn" });
        return;
      }
      splitAt = Number((target.startSec + target.duration / 2).toFixed(2));
    }

    session.undo.push();
    const orig = layer.clips[clipIdx];
    if (!orig) return;

    const leftDur = Number((splitAt - orig.startSec).toFixed(2));
    const rightDur = Number((orig.duration - leftDur).toFixed(2));
    const peaks = orig.peaks || [];

    const leftClip: StudioClip = {
      ...cloneClip(orig),
      duration: leftDur,
      peaks: peaks.slice(0, Math.max(8, Math.floor(peaks.length / 2))),
    };
    const rightClip: StudioClip = {
      ...cloneClip(orig),
      id: session.makeId("clp"),
      name: `${orig.name} (2)`,
      startSec: splitAt,
      duration: rightDur,
      trimStart: (orig.trimStart || 0) + leftDur,
      peaks: peaks.slice(Math.floor(peaks.length / 2)),
    };

    layer.clips.splice(clipIdx, 1, leftClip, rightClip);
    ui.selectedClipId = rightClip.id;
    session.persistState();
    rerender(session);
    session.showToast(session.t("studioSplitOk"), { undoable: true });
  }

  function joinClipsOnSelectedLayer(): void {
    const session = requireSession();
    if (!session) return;
    const { layer } = selectedLayerAndClip(session);
    if (!layer || layer.clips.length < 2) {
      session.showToast(session.t("toastJoinNeedTwo"), { variant: "warn" });
      return;
    }

    session.undo.push();
    const sorted = [...layer.clips].sort((a, b) => a.startSec - b.startSec);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const mergedEnd = Math.max(...sorted.map((c) => c.startSec + c.duration));

    const merged: StudioClip = {
      id: first.id,
      name: first.name.replace(/\s*\(\d+\)$/, ""),
      startSec: first.startSec,
      duration: Number((mergedEnd - first.startSec).toFixed(2)),
      trimStart: first.trimStart || 0,
      gain: first.gain || 1,
      stretchRate: 1,
      fadeIn: first.fadeIn,
      fadeOut: last.fadeOut,
      mediaId: first.mediaId,
      peaks: sorted.reduce<number[]>((acc, c) => acc.concat(c.peaks || []), []).slice(0, 64),
      synthNotes: sorted.reduce<number[]>((acc, c) => acc.concat(c.synthNotes || []), []),
    };
    if (first.tag) merged.tag = first.tag;

    layer.clips = [merged];
    session.ui.selectedClipId = merged.id;
    session.persistState();
    rerender(session);
    session.showToast(session.t("toastJoined"), { undoable: true });
  }

  function applyClipTransform(kind: ClipTransformKind): void {
    const session = requireSession();
    if (!session) return;
    const { clip } = selectedLayerAndClip(session);
    if (!clip) return;

    session.undo.push();

    if (kind === "trim") {
      clip.duration = Math.max(0.6, Number((clip.duration * 0.85).toFixed(2)));
      session.showToast(session.t("studioTrimOk"), { undoable: true });
    } else if (kind === "fade") {
      clip.fadeIn = !clip.fadeIn;
      clip.fadeOut = !clip.fadeOut;
      session.showToast(session.t("studioFadeOk"), { undoable: true });
    } else if (kind === "normalize") {
      clip.gain = 1.05;
      clip.peaks = (clip.peaks || []).map((p) => Number(Math.min(0.98, p * 1.18).toFixed(2)));
      session.showToast(session.t("studioNormOk"), { undoable: true });
    }

    session.persistState();
    rerender(session);
  }

  function stretchSelectedClip(factor: number): void {
    const session = requireSession();
    if (!session) return;
    const { clip } = selectedLayerAndClip(session);
    if (!clip) return;

    session.undo.push();

    if (factor === 0) {
      const prevRate = clip.stretchRate || 1;
      clip.duration = Number(Math.max(0.6, Math.min(40, clip.duration * prevRate)).toFixed(2));
      clip.stretchRate = 1;
    } else {
      clip.duration = Math.max(0.6, Math.min(40, Number((clip.duration * factor).toFixed(2))));
      clip.stretchRate = Number(((clip.stretchRate || 1) / factor).toFixed(2));
    }

    session.persistState();
    rerender(session);
    session.showToast(`${session.t("toastStretchApplied")} (${clip.duration}s)`, {
      undoable: true,
    });
  }

  function applyAudacityEffect(fx: AudacityEffect): void {
    const session = requireSession();
    if (!session) return;
    const { clip } = selectedLayerAndClip(session);
    if (!clip) return;

    session.undo.push();

    if (fx === "denoise") {
      clip.peaks = (clip.peaks || []).map((p) => Number(Math.max(0.08, p - 0.08).toFixed(2)));
      clip.fxTag = "DeNoise";
    } else if (fx === "compress") {
      clip.peaks = (clip.peaks || []).map((p) => Number((0.35 + p * 0.5).toFixed(2)));
      clip.fxTag = "Comp";
    } else if (fx === "reverse") {
      clip.peaks = [...(clip.peaks || [])].reverse();
      clip.reversed = !clip.reversed;
      clip.fxTag = "Rev";
    } else if (fx === "reverb") {
      clip.duration = Number((clip.duration + 0.6).toFixed(2));
      clip.fxTag = "Reverb";
    } else if (fx === "silence") {
      clip.silenced = !clip.silenced;
      clip.fxTag = clip.silenced ? "Muted" : "";
    }

    session.persistState();
    rerender(session);
    session.showToast(`${session.t("toastFxApplied")}: ${fx}`, { undoable: true });
  }

  function setAllLayersWaveMode(mode: WaveMode): void {
    const session = requireSession();
    if (!session) return;
    session.undo.push();
    session.project.layers.forEach((layer) => {
      layer.waveMode = mode;
    });
    session.persistState();
    rerender(session);
  }

  function moveTrackLayer(delta: number): void {
    const session = requireSession();
    if (!session) return;

    const layers = session.project.layers;
    const idx = layers.findIndex((l) => l.id === session.ui.selectedLayerId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= layers.length) return;

    session.undo.push();
    const tmp = layers[idx];
    layers[idx] = layers[target];
    layers[target] = tmp;
    session.persistState();
    rerender(session);
    session.showToast(session.t("toastLayerMoved"), { undoable: true });
  }

  function addTrackLayer(): void {
    const session = requireSession();
    if (!session) return;

    const project = session.project;
    session.undo.push();

    const n = project.layers.length + 1;
    const layer: StudioLayer = {
      id: session.makeId("lyr"),
      name: `Layer ${n}`,
      color: LAYER_COLORS[n % LAYER_COLORS.length] ?? DEFAULT_LAYER_COLOR,
      instrument: project.instrument || "phin",
      volume: 0.85,
      muted: false,
      solo: false,
      channelMode: "stereo",
      waveMode: "wave",
      missingMedia: false,
      clips: [],
    };
    project.layers.push(layer);
    session.ui.selectedLayerId = layer.id;
    session.persistState();
    rerender(session);
    session.showToast(session.t("studioLayerAdded"), { undoable: true });
  }

  function duplicateSelectedLayer(): void {
    const session = requireSession();
    if (!session) return;
    const { layer } = selectedLayerAndClip(session);
    if (!layer) return;

    session.undo.push();
    const copy = cloneLayer(layer);
    copy.id = session.makeId("lyr");
    copy.name = `${layer.name} (Copy)`;
    copy.clips.forEach((c) => {
      c.id = session.makeId("clp");
    });
    session.project.layers.push(copy);
    session.ui.selectedLayerId = copy.id;
    session.persistState();
    rerender(session);
    session.showToast(session.t("studioLayerDup"), { undoable: true });
  }

  function deleteSelectedLayer(): void {
    const session = requireSession();
    if (!session) return;

    if (session.project.layers.length <= 1) {
      session.showToast(session.t("studioLayerMinOne"), { variant: "warn" });
      return;
    }

    const remove = (): void => {
      session.undo.push();
      session.project.layers = session.project.layers.filter(
        (l) => l.id !== session.ui.selectedLayerId,
      );
      session.ui.selectedLayerId = session.project.layers[0]?.id ?? null;
      session.persistState();
      rerender(session);
      session.showToast(session.t("studioLayerDeleted"), { undoable: true });
    };

    if (session.openConfirm) {
      session.openConfirm(
        session.t("confirmDeleteLayerTitle"),
        session.t("confirmDeleteLayerBody"),
        remove,
      );
    } else {
      remove();
    }
  }

  function deleteSelectedClipOrLayer(forceLayer = false): void {
    const session = requireSession();
    if (!session) return;

    const layer = session.project.layers.find((l) => l.id === session.ui.selectedLayerId);
    if (!layer) return;

    if (!forceLayer && session.ui.selectedClipId) {
      const clipIdx = (layer.clips || []).findIndex((c) => c.id === session.ui.selectedClipId);
      if (clipIdx >= 0) {
        session.undo.push();
        layer.clips.splice(clipIdx, 1);
        session.ui.selectedClipId = layer.clips[0]?.id ?? null;
        session.persistState();
        rerender(session);
        session.showToast("ลบคลิปที่เลือกแล้ว", { undoable: true });
        return;
      }
    }

    deleteSelectedLayer();
  }

  function moveClipToLayerAction(
    fromLayerId: string,
    clipId: string,
    toLayerId: string,
    newStartSec?: number,
    skipUndoPush = false,
  ): boolean {
    const session = requireSession();
    if (!session) return false;

    const project = session.project;
    const fromLayer = project.layers.find((l) => l.id === fromLayerId);
    const toLayer = project.layers.find((l) => l.id === toLayerId);
    if (!fromLayer || !toLayer || fromLayer.id === toLayer.id) return false;
    if (!(fromLayer.clips || []).some((c) => c.id === clipId)) return false;

    if (!skipUndoPush) session.undo.push();

    const result = moveClipToLayer(
      project,
      fromLayerId,
      clipId,
      toLayerId,
      newStartSec,
      pushModeOf(session),
      (prefix) => session.makeId(prefix),
    );
    if (!result.ok) return false;

    session.ui.selectedLayerId = toLayer.id;
    session.ui.selectedClipId = clipId;
    session.persistState();
    rerender(session);

    const suffix = result.cut
      ? ` · ${session.t("toastTrackCut")}`
      : result.pushed
        ? ` · ${session.t("toastTrackPushed")}`
        : "";
    session.showToast(`${session.t("toastTrackMovedLayer")}: ${result.toLayerName}${suffix}`, {
      undoable: true,
      channel: "trackmove",
    });
    return true;
  }

  function buildWaveform(
    peaks: number[],
    waveMode: WaveMode,
    accentColor: string,
    silenced?: boolean,
  ): SVGSVGElement | null {
    if (!doc) return null;
    return buildClipWaveformSvg(doc, peaks, waveMode, accentColor, silenced);
  }

  function render(): void {
    renderStudio();
  }

  return {
    getPxPerSec: (zoomPct) => getPxPerSec(zoomPct ?? requireSession()?.ui.zoomPct ?? 100),
    getTrackHeaderWidth: headerWidth,
    getTimelineTotalSec: (project) => {
      const p = project ?? requireSession()?.project;
      return p ? getTimelineTotalSec(p) : 16;
    },
    formatSec,
    renderStudio,
    buildClipWaveformSvg: buildWaveform,
    renderPracticeVideoDock,
    renderMinimap,
    updatePlayheadVisual,
    splitActiveClip,
    joinClipsOnSelectedLayer,
    applyClipTransform,
    stretchSelectedClip,
    applyAudacityEffect,
    setAllLayersWaveMode,
    moveTrackLayer,
    addTrackLayer,
    duplicateSelectedLayer,
    deleteSelectedLayer,
    deleteSelectedClipOrLayer,
    applyMagneticEdgeSnap,
    sliceClipAudioData,
    resolveLayerCollisions: (layer, anchorClipId, pushMode) => {
      const session = requireSession();
      const mode = pushMode ?? (session ? pushModeOf(session) : true);
      return resolveLayerCollisions(layer, anchorClipId, mode, session
        ? (prefix) => session.makeId(prefix)
        : undefined);
    },
    moveClipToLayer: moveClipToLayerAction,
  };
}
