import "./styles/v13-glass.css";
import "./inspector.css";
import "./print.css";

import { apiUrl, authorizedFetch, currentIdToken, deleteAccount, deleteJob, listJobs, loadRuntimeConfig } from "./api";
import { makeCorrectionBundle } from "./correction-export";
import { Editor } from "./editor";
import type { PitchContourEvent } from "./events";
import { download, renderDoc, renderPrint, safeFilename, toDocx, toText, type ExportDoc } from "./export";
import { toMusicXml } from "./export-musicxml";
import { renderInspector } from "./inspector";
import { mapSheet, type Sheet } from "./notemapper/mapper";
import { openStrings } from "./notemapper/positions";
import { PROFILES } from "./notemapper/profile";
import { saveLatencyMs, storedLatencyMs } from "./settings";
import { mountShareView } from "./share-view";
import { isLegatoUnsure, isUnsure } from "./sheetview";
import { setScorePlayhead } from "./tabsheet";
import { clampLatency, defaultLatencyMs, LATENCY_STEP_MS } from "./timing";
import { parseYouTubeLink } from "./youtube-link";

import * as audioEngine from "./v13/audio-engine";
import * as backend from "./v13/backend-bridge";
import { createCassetteController } from "./v13/cassette-deck";
import { applyI18nDom, getLang, initI18n, LANG_LABELS, setLang, t, type Lang } from "./v13/i18n";
import { sheetToCompositionItems, syncProjectSheet } from "./v13/score-bridge";
import * as scoreEditor from "./v13/score-editor";
import * as storage from "./v13/storage-db";
import {
  createStudioController,
  defaultMakeId,
  escapeHtml,
  LAYER_COLORS,
  makeWavePeaks,
  type AudacityEffect,
  type ClipTransformKind,
  type StudioSession,
} from "./v13/studio-timeline";
import { openTabGuideModal } from "./v13/tab-guide";
import type {
  AppState,
  ChannelMode,
  CompositionItem,
  MusicalKeyId,
  PhinTuningId,
  ScaleLockId,
  StudioInstrument,
  StudioLayer,
  StudioProject,
  TimelineUnit,
  UiState,
  WaveMode,
  WorkspaceTab,
} from "./v13/types";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

/* ------------------------------------------------------------------ */
/* Share route short-circuit                                          */
/* ------------------------------------------------------------------ */

const shareToken = new URLSearchParams(location.hash.slice(1)).get("share");
const isShareMode = Boolean(shareToken && /^[A-Za-z0-9_-]{40,100}$/.test(shareToken));

if (isShareMode && shareToken) {
  document.querySelector(".topbar")?.setAttribute("hidden", "");
  $("appMain")?.setAttribute("hidden", "");
  document.querySelector(".app-footer")?.setAttribute("hidden", "");
  const shareRoot = $("sharePage");
  if (shareRoot) {
    shareRoot.hidden = false;
    // Resolve runtime config first so cross-origin APIs and “คัดลอกไปยัง
    // บัญชีของฉัน” work on a cold share link.
    void (async () => {
      try {
        await loadRuntimeConfig();
      } catch {
        /* fall back to same-origin */
      }
      mountShareView(shareRoot, shareToken, {
        apiUrl,
        authenticate: async () => currentIdToken(),
      });
    })();
  }
}

/* ------------------------------------------------------------------ */
/* App state, UI state & Undo/Redo                                    */
/* ------------------------------------------------------------------ */

const MAX_HISTORY = 35;
const undoStack: string[] = [];
const redoStack: string[] = [];

function createStarterProjects(): StudioProject[] {
  const now = Date.now();
  return [
    {
      id: defaultMakeId("proj"),
      title: "ลายพิณลำเพลิน (Lam Plearn)",
      composer: "Melody Studio",
      lyrics: "",
      bpm: 108,
      musicalKey: "phin_pentatonic",
      instrument: "phin",
      lai: "yai",
      tuning: "yai",
      strings: 3,
      refVideo: null,
      updatedAt: now,
      layers: [
        {
          id: defaultMakeId("lyr"),
          name: "พิณอีสานหลัก (Lead Phin)",
          color: "#d4a857",
          instrument: "phin",
          volume: 0.88,
          muted: false,
          solo: false,
          channelMode: "stereo",
          waveMode: "wave",
          missingMedia: false,
          clips: [
            {
              id: defaultMakeId("clp"),
              name: "Lam Plearn Riff A",
              startSec: 0.5,
              duration: 5.5,
              trimStart: 0,
              gain: 1,
              stretchRate: 1,
              fadeIn: false,
              fadeOut: false,
              mediaId: null,
              peaks: makeWavePeaks(13, 44),
              synthNotes: [69, 72, 74, 76, 74, 72, 69, 67, 64, 67, 69],
            },
          ],
        },
        {
          id: defaultMakeId("lyr"),
          name: "แคนประสาน (Khaen Drone)",
          color: "#7fa8d4",
          instrument: "khaen",
          volume: 0.65,
          muted: false,
          solo: false,
          channelMode: "stereo",
          waveMode: "wave",
          missingMedia: false,
          clips: [
            {
              id: defaultMakeId("clp"),
              name: "Am Harmony Pad",
              startSec: 1.5,
              duration: 6.0,
              trimStart: 0,
              gain: 0.9,
              stretchRate: 1,
              fadeIn: true,
              fadeOut: true,
              mediaId: null,
              peaks: makeWavePeaks(41, 44),
              synthNotes: [57, 64, 57, 60, 57, 64],
            },
          ],
        },
      ],
      compositionItems: scoreEditor.createPhinDemoItems(),
    },
    {
      id: defaultMakeId("proj"),
      title: "เสียงแคนริมโขง (Mekong Khaen)",
      composer: "Isan Folk Ensemble",
      lyrics: "",
      bpm: 94,
      musicalKey: "D_minor",
      instrument: "khaen",
      lai: "noi",
      tuning: "noi",
      strings: 3,
      refVideo: null,
      updatedAt: now - 10_000,
      layers: [
        {
          id: defaultMakeId("lyr"),
          name: "แคนนำทำนอง (Lead Khaen)",
          color: "#6bc28c",
          instrument: "khaen",
          volume: 0.84,
          muted: false,
          solo: false,
          channelMode: "stereo",
          waveMode: "infrared",
          missingMedia: false,
          clips: [
            {
              id: defaultMakeId("clp"),
              name: "Mekong Phrase 1",
              startSec: 0.4,
              duration: 6.2,
              trimStart: 0,
              gain: 1,
              stretchRate: 1,
              fadeIn: true,
              fadeOut: false,
              mediaId: null,
              peaks: makeWavePeaks(73, 44),
              synthNotes: [62, 65, 69, 72, 69, 65, 62, 60, 62],
            },
          ],
        },
      ],
      compositionItems: [
        { id: scoreEditor.uid(), type: "chord", chord: "Dm", dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 62, dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 65, dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 69, dur: 1 },
        { id: scoreEditor.uid(), type: "chord", chord: "C", dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 67, dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 64, dur: 1 },
        { id: scoreEditor.uid(), type: "chord", chord: "Am", dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 69, dur: 2 },
      ],
    },
    {
      id: defaultMakeId("proj"),
      title: "เมโลดี้ราตรี (Midnight Glass)",
      composer: "Studio Lo-Fi",
      lyrics: "",
      bpm: 86,
      musicalKey: "C_major",
      instrument: "piano",
      strings: 3,
      refVideo: null,
      updatedAt: now - 20_000,
      layers: [
        {
          id: defaultMakeId("lyr"),
          name: "เปียโนไฟฟ้า (Glass Keys)",
          color: "#c688b5",
          instrument: "piano",
          volume: 0.86,
          muted: false,
          solo: false,
          channelMode: "stereo",
          waveMode: "split",
          missingMedia: false,
          clips: [
            {
              id: defaultMakeId("clp"),
              name: "Night Chords A",
              startSec: 0.2,
              duration: 6.4,
              trimStart: 0,
              gain: 1,
              stretchRate: 1,
              fadeIn: true,
              fadeOut: true,
              mediaId: null,
              peaks: makeWavePeaks(97, 44),
              synthNotes: [60, 64, 67, 71, 69, 67, 64, 60],
            },
          ],
        },
      ],
      compositionItems: [
        { id: scoreEditor.uid(), type: "chord", chord: "C", dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 60, dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 64, dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 67, dur: 1 },
        { id: scoreEditor.uid(), type: "chord", chord: "G", dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 71, dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 69, dur: 1 },
        { id: scoreEditor.uid(), type: "chord", chord: "F", dur: 1 },
        { id: scoreEditor.uid(), type: "note", midi: 65, dur: 2 },
      ],
    },
  ];
}

let state: AppState = {
  activeTab: "home",
  activeProjectId: null,
  projects: [],
  prefs: { ...storage.DEFAULT_PREFS },
  eq: { low: 0, mid: 0, high: 0, pitch: 0 },
  masterVol: 0.82,
};

const ui: UiState = {
  selectedLayerId: null,
  selectedClipId: null,
  playheadSec: 0,
  isPlayingStudio: false,
  scrubSpeed: 0,
  isRecording: false,
  loop: false,
  click: false,
  dawGrid: true,
  timelineUnit: "sec",
  clipEdgeMode: "trim",
  zoomPct: 100,
  showEq: false,
  scoreMode: "edit",
  scoreViewFilter: "all",
  scoreDuration: 1,
  scoreZoom: 100,
  phinTuning: "Am",
  scaleLock: "free",
  uploadTab: "audio",
  pendingUpload: null,
  confirmCallback: null,
  tapTimes: [],
  relinkLayerId: null,
  editLayerColor: "#d4a857",
  dragTrackIdx: null,
  lastSyncedExportProjectId: null,
  lastFocusedElement: null,
  practiceSpeed: 1,
  practiceLoop: false,
  loopStartSec: 0,
  loopEndSec: 10,
  latencyOffsetMs: storedLatencyMs() ?? defaultLatencyMs(null),
};

let authState: backend.BackendAuthState = { signedIn: false };
let selectedTabNoteIdx: number | null = null;
/** True while the Score transport is running (Space toggles Play/Stop). */
let scorePlaying = false;
let scoreAudioRaf: number | null = null;
let scoreAudioObjectUrl: string | null = null;
let scoreAudioLoadedMediaId: string | null = null;
let scoreAudioSourceChoice: string | null = null;
let scoreAudioProjectId: string | null = null;
let scoreAudioPreferredMediaId: string | null = null;
let scoreTabOnly = true;
let lastUploadedFile: File | null = null;
let lastTranscriptionResult: Parameters<typeof backend.exportTeamCorrection>[0]["rawResult"] | null = null;
let lastAudioSha: string | null = null;
const tabEditor = new Editor();

let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let mouseHudMoveListener: ((e: PointerEvent) => void) | null = null;
let saveTimer: number | null = null;

function getActiveProjectIndex(): number {
  const idx = state.projects.findIndex((p) => p.id === state.activeProjectId);
  return idx >= 0 ? idx : 0;
}

function getActiveProject(): StudioProject {
  if (!state.projects.length) state.projects = createStarterProjects();
  let p = state.projects.find((item) => item.id === state.activeProjectId);
  if (!p) {
    p = state.projects[0];
    state.activeProjectId = p.id;
  }
  return p;
}

function pushUndoSnapshot(raw?: unknown): void {
  const snap = typeof raw === "string" ? raw : JSON.stringify(state.projects);
  undoStack.push(snap);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

function performUndo(): void {
  if (!undoStack.length) {
    showToast(t("toastNothingUndo"));
    return;
  }
  redoStack.push(JSON.stringify(state.projects));
  const prev = undoStack.pop()!;
  state.projects = JSON.parse(prev) as StudioProject[];
  persistState(true);
  renderAll();
  updateUndoButtons();
  showToast(t("toastUndoDone"));
}

function performRedo(): void {
  if (!redoStack.length) {
    showToast(t("toastNothingRedo"));
    return;
  }
  undoStack.push(JSON.stringify(state.projects));
  const next = redoStack.pop()!;
  state.projects = JSON.parse(next) as StudioProject[];
  persistState(true);
  renderAll();
  updateUndoButtons();
  showToast(t("toastRedoDone"));
}

function updateUndoButtons(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-undo-action").forEach((b) => {
    b.disabled = undoStack.length === 0;
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-redo-action").forEach((b) => {
    b.disabled = redoStack.length === 0;
  });
}

function persistState(force = false): void {
  const pill = $("saveStatusPill");
  if (!state.prefs.autoSave && !force) {
    if (pill) pill.textContent = t("footerUnsaved", "ยังไม่บันทึก");
    return;
  }
  if (pill) pill.textContent = t("footerSaving", "กำลังบันทึก...");
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const res = storage.saveStateLocal(state);
    if (pill) {
      pill.textContent = res.ok
        ? t("footerSaved", "บันทึกแล้ว")
        : res.quotaExceeded
          ? t("footerQuotaErr", "พื้นที่เต็ม")
          : t("footerUnsaved", "บันทึกไม่สำเร็จ");
    }
  }, force ? 10 : 120);
}

function showToast(
  message: string,
  opts: { variant?: "warn" | "info" | "error" | "danger"; undoable?: boolean; channel?: string } = {},
): void {
  const box = $("toastContainer");
  if (!box) return;
  if (opts.channel) {
    box.querySelectorAll(`[data-channel="${opts.channel}"]`).forEach((el) => el.remove());
  }
  const el = document.createElement("div");
  el.className = "toast" + (opts.variant ? ` is-${opts.variant === "error" ? "danger" : opts.variant}` : "");
  if (opts.channel) el.dataset.channel = opts.channel;

  const span = document.createElement("span");
  span.textContent = message;
  el.appendChild(span);

  if (opts.undoable && undoStack.length) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-undo-btn";
    btn.textContent = t("btnUndo", "ย้อนกลับ");
    btn.onclick = () => {
      el.remove();
      performUndo();
    };
    el.appendChild(btn);
  }
  box.appendChild(el);
  window.setTimeout(() => el.remove(), 3400);
}

function openModal(id: string): void {
  const el = $(id);
  if (!el) return;
  ui.lastFocusedElement = document.activeElement as HTMLElement | null;
  el.classList.remove("hidden");
  el.querySelector<HTMLElement>("button, input, select, textarea")?.focus();
}

function closeModal(id: string): void {
  const el = $(id);
  if (!el) return;
  el.classList.add("hidden");
  ui.lastFocusedElement?.focus();
}

function closePopovers(): void {
  $("langDropdown")?.classList.add("hidden");
  const pop = $("moreToolsPopover");
  if (pop && !pop.classList.contains("hidden")) {
    pop.classList.add("hidden");
    $("btnMoreStudioTools")?.setAttribute("aria-expanded", "false");
  }
}

function closeAllModals(): void {
  document.querySelectorAll<HTMLElement>(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
  closePopovers();
}

function openConfirmModal(title: string, body: string, onConfirm: () => void): void {
  const tEl = $("confirmModalTitle");
  const bEl = $("confirmModalBody");
  if (tEl) tEl.textContent = title;
  if (bEl) bEl.textContent = body;
  ui.confirmCallback = onConfirm;
  openModal("confirmModal");
}

function switchTab(tabId: WorkspaceTab): void {
  if (state.activeTab === "score" && tabId !== "score" && scorePlaying) {
    stopScorePlaybackAll();
  }
  state.activeTab = tabId;
  closePopovers();
  document.querySelectorAll<HTMLElement>(".nav-tab").forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll<HTMLElement>(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${tabId}`);
  });
  persistState();
  renderAll();
}

/* ------------------------------------------------------------------ */
/* Controllers (Cassette + Multitrack Timeline)                       */
/* ------------------------------------------------------------------ */

let studioCtrl: ReturnType<typeof createStudioController>;
let cassetteCtrl: ReturnType<typeof createCassetteController>;

function updateTransportButtons(): void {
  const playBtn = $("btnStudioPlay");
  if (playBtn) {
    playBtn.classList.toggle("is-playing", ui.isPlayingStudio);
    const label = playBtn.querySelector("span");
    if (label) label.textContent = ui.isPlayingStudio ? t("btnPause", "หยุดชั่วคราว") : t("btnPlay", "เล่น");
  }
  const recBtn = $("btnStudioRec");
  if (recBtn) recBtn.classList.toggle("is-recording", ui.isRecording);

  const rewBadge = $("rewSpeedBadge");
  const ffBadge = $("ffSpeedBadge");
  if (rewBadge) rewBadge.textContent = ui.scrubSpeed < 0 ? `×${Math.abs(ui.scrubSpeed)}` : "";
  if (ffBadge) ffBadge.textContent = ui.scrubSpeed > 0 ? `×${ui.scrubSpeed}` : "";
  $("btnStudioRew")?.classList.toggle("btn-active", ui.scrubSpeed < 0);
  $("btnStudioFf")?.classList.toggle("btn-active", ui.scrubSpeed > 0);
  $("btnStudioLoop")?.classList.toggle("btn-active", ui.loop);
  const loopChk = $<HTMLInputElement>("practiceLoop");
  if (loopChk) loopChk.checked = ui.loop;
  $("btnStudioClick")?.classList.toggle("btn-active", ui.click);

  const stateLbl = $("cassetteStateLabel");
  if (stateLbl) {
    stateLbl.textContent = ui.scrubSpeed !== 0
      ? `${ui.scrubSpeed < 0 ? "REW" : "FF"} ×${Math.abs(ui.scrubSpeed)}`
      : ui.isPlayingStudio
        ? t("cassettePlaying", "กำลังเล่น")
        : t("cassetteIdle", "พร้อมเล่น");
  }
}

function syncPracticeVideoElement(action: "play" | "pause" | "seek", sec?: number): void {
  const vid = $("studioVideoFrame")?.querySelector("video") as HTMLVideoElement | null;
  if (!vid) return;
  try {
    vid.playbackRate = Math.max(0.5, Math.min(1.25, ui.practiceSpeed || 1));
    if (typeof sec === "number" && Number.isFinite(sec)) {
      if (Math.abs(vid.currentTime - sec) > 0.25) vid.currentTime = sec;
    }
    if (action === "play") void vid.play().catch(() => {});
    else if (action === "pause") vid.pause();
  } catch {
    /* video element not ready */
  }
}

function stopStudio(): void {
  audioEngine.stopStudioPlayback();
  syncPracticeVideoElement("pause");
  ui.isPlayingStudio = false;
  ui.scrubSpeed = 0;
  updateTransportButtons();
  studioCtrl?.updatePlayheadVisual();
}

async function rehydrateIndexedDbMedia(): Promise<void> {
  try {
    const ids = new Set(await storage.listMediaIds());
    for (const proj of state.projects) {
      for (const layer of proj.layers) {
        let missing = false;
        for (const clip of layer.clips) {
          if (clip.mediaId) {
            if (!ids.has(clip.mediaId)) {
              missing = true;
            } else {
              const record = await storage.getMediaBlob(clip.mediaId);
              if (record?.blob) {
                const decoded = await audioEngine.decodeMediaBlob(clip.mediaId, record.blob);
                if (decoded) {
                  clip.peaks = decoded.peaks;
                }
              }
            }
          }
        }
        layer.missingMedia = missing;
      }
      // Restore a local reference video's object URL after a reload.
      const rv = proj.refVideo;
      if (rv?.type === "local" && rv.mediaId && !rv.objectUrl && ids.has(rv.mediaId)) {
        const record = await storage.getMediaBlob(rv.mediaId);
        if (record?.blob) rv.objectUrl = URL.createObjectURL(record.blob);
      }
    }
  } catch {
    /* IndexedDB unavailable */
  }
}

function getStudioSession(): StudioSession | null {
  const project = getActiveProject();
  return {
    project,
    ui,
    prefs: state.prefs,
    projectIndex: getActiveProjectIndex(),
    projectCount: state.projects.length,
    undo: {
      snapshot: () => JSON.stringify(state.projects),
      push: (snap?: unknown) => pushUndoSnapshot(snap),
    },
    persistState: () => persistState(),
    showToast: (msg, o) => showToast(msg, o),
    t: (key) => t(key),
    makeId: (prefix) => defaultMakeId(prefix),
    renderStudio: () => studioCtrl.renderStudio(),
    openTrackSettings: (layerId, clipId) => openTrackSettingsModal(layerId, clipId),
    openEditLayer: (layerId) => openEditLayerModal(layerId),
    openConfirm: (title, body, cb) => openConfirmModal(title, body, cb),
    makeWavePeaks: (seed, count) => makeWavePeaks(seed, count),
    updateTransportButtons,
  };
}

studioCtrl = createStudioController({ getSession: getStudioSession });

cassetteCtrl = createCassetteController({
  getProjects: () => state.projects,
  getActiveProjectIndex,
  audio: { playTapeTick: (freq) => audioEngine.playTapeTick(freq) },
  stopStudio,
  rehydrateMedia: () => void rehydrateIndexedDbMedia().then(() => studioCtrl.renderStudio()),
  persistState: () => persistState(),
  renderAll: () => renderAll(),
  showToast: (msg, o) => showToast(msg, o),
  t: (key) => t(key),
  applySwitch: (outcome) => {
    state.activeProjectId = outcome.project.id;
    ui.selectedLayerId = outcome.selectedLayerId;
    ui.selectedClipId = outcome.selectedClipId;
    ui.playheadSec = outcome.playheadSec;
    ui.phinTuning = outcome.phinTuning;
    selectedTabNoteIdx = null;
  },
  transport: {
    getSpeed: () => ui.scrubSpeed,
    setSpeed: (s) => {
      ui.scrubSpeed = s;
    },
    getPlayheadSec: () => ui.playheadSec,
    setPlayheadSec: (sec) => {
      ui.playheadSec = sec;
    },
    isPlaying: () => ui.isPlayingStudio,
    setPlaying: (p) => {
      ui.isPlayingStudio = p;
    },
    isLooping: () => ui.loop,
    totalSec: () => studioCtrl.getTimelineTotalSec(getActiveProject()),
    startScrub: (opts) => {
      audioEngine.startScrubTransport(opts.speed, {
        startSec: opts.startSec,
        totalSec: opts.totalSec,
        loop: opts.loop,
        onTick: opts.onTick,
        onEnd: opts.onEnd,
      });
    },
    updateButtons: updateTransportButtons,
  },
  refreshPlayhead: () => studioCtrl.updatePlayheadVisual(),
});

/* ------------------------------------------------------------------ */
/* ExportDoc builder (bridges StudioProject <-> tabsheet/export/xml)  */
/* ------------------------------------------------------------------ */

function resolveTuningInfo(project: StudioProject): {
  profileId: "phin" | "guitar";
  lai: string;
  tuningKey: string;
  strings: number;
  tuningNotes: string[];
  instrumentLabel: string;
  laiLabel: string;
  tuningLabel: string;
} {
  const profileId = project.instrument === "guitar" ? "guitar" : "phin";
  const profile = PROFILES[profileId] ?? PROFILES.phin;
  const laiKey = project.lai && profile.lai[project.lai] ? project.lai : profile.default_lai;
  const laiDef = profile.lai[laiKey];
  const tuningKey = project.tuning && profile.tunings[project.tuning] ? project.tuning : laiDef.tuning;
  const tuningDef = profile.tunings[tuningKey] ?? Object.values(profile.tunings)[0];
  return {
    profileId,
    lai: laiKey,
    tuningKey,
    strings: project.strings ?? tuningDef.strings.length,
    tuningNotes: tuningDef.strings,
    instrumentLabel: profile.name_th,
    laiLabel: laiDef.name_th,
    tuningLabel: tuningDef.name_th,
  };
}

function buildExportDoc(project: StudioProject): ExportDoc {
  const sheet = syncProjectSheet(project);
  project.sheet = sheet;
  const info = resolveTuningInfo(project);
  return {
    title: project.title || "Melodify",
    instrument: info.instrumentLabel,
    lai: info.laiLabel,
    tuning: info.tuningLabel,
    offset: 0,
    pos: ui.scoreViewFilter === "thai" ? "none" : "tab",
    strings: info.strings,
    tuningNotes: info.tuningNotes,
    sheet,
  };
}

/* ------------------------------------------------------------------ */
/* Rendering: Home, Studio, Score + SVG Tab Book + Inspector, Publish */
/* ------------------------------------------------------------------ */

function renderHome(): void {
  const grid = $("projectsGrid");
  if (grid) {
    grid.innerHTML = state.projects
      .map((p) => {
        const active = p.id === state.activeProjectId;
        return `<article class="project-card${active ? " active" : ""}" data-open-proj="${escapeHtml(p.id)}">
          <div class="project-card-head">
            <strong>${escapeHtml(p.title)}</strong>
            <span class="badge">${p.bpm} BPM</span>
          </div>
          <div class="project-card-meta">${escapeHtml(p.composer || "Melodify")} · ${p.layers.length} layers · ${p.compositionItems.length} items</div>
          <div class="project-card-actions">
            <button type="button" class="btn btn-sm btn-primary" data-proj-action="studio" data-proj-id="${escapeHtml(p.id)}">Studio</button>
            <button type="button" class="btn btn-sm" data-proj-action="score" data-proj-id="${escapeHtml(p.id)}">โน้ต &amp; แท็บ</button>
          </div>
        </article>`;
      })
      .join("");
  }
}

async function refreshCloudProjectsUi(): Promise<void> {
  const cloudGrid = $("cloudProjectsGrid");
  if (!cloudGrid) return;
  if (!authState.signedIn) {
    cloudGrid.innerHTML = `<p style="color:var(--text-3);font-size:13px">${escapeHtml(t("authSub", "เข้าสู่ระบบ Google เพื่อดูและซิงค์งานบนเซิร์ฟเวอร์"))}</p>`;
    return;
  }
  try {
    const items = await backend.fetchCloudProjects();
    if (!items.length) {
      cloudGrid.innerHTML = `<p style="color:var(--text-3);font-size:13px">ยังไม่มีโปรเจกต์บนเซิร์ฟเวอร์ — กดบันทึกหรือแชร์จากหน้าส่งออกได้ทันที</p>`;
      return;
    }
    cloudGrid.innerHTML = items
      .map((proj) => {
        const secCount = proj.sections?.length ?? 0;
        return `<article class="project-card" data-cloud-id="${escapeHtml(proj.id)}">
          <div class="project-card-head"><strong>${escapeHtml(proj.name)}</strong><span class="badge">${secCount} ท่อน</span></div>
          <div class="project-card-meta">${new Date(proj.updated_at).toLocaleString()}</div>
          <div class="project-card-actions">
            <button type="button" class="btn btn-sm btn-primary" data-cloud-open="${escapeHtml(proj.id)}">เปิดใน Studio</button>
          </div>
        </article>`;
      })
      .join("");
  } catch {
    cloudGrid.innerHTML = `<p style="color:var(--text-3);font-size:13px">ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ในขณะนี้</p>`;
  }
}

function formatJobTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

async function renderJobHistory(): Promise<void> {
  const list = $("jobHistoryList");
  if (!list) return;
  if (!authState.signedIn) {
    list.innerHTML = `<p style="color:var(--text-3);font-size:12.5px;margin:0">${escapeHtml(
      t("jobHistorySignedOut", "เข้าสู่ระบบเพื่อดูประวัติงานบนเซิร์ฟเวอร์"),
    )}</p>`;
    return;
  }
  list.innerHTML = `<p style="color:var(--text-3);font-size:12.5px;margin:0">${escapeHtml(t("jobHistoryLoading", "กำลังโหลด..."))}</p>`;
  try {
    const jobs = await listJobs();
    if (!jobs.length) {
      list.innerHTML = `<p style="color:var(--text-3);font-size:12.5px;margin:0">${escapeHtml(
        t("jobHistoryEmpty", "ยังไม่มีงานที่ถอดไว้บนเซิร์ฟเวอร์"),
      )}</p>`;
      return;
    }
    list.innerHTML = jobs
      .map((job) => {
        const when = job.created ? new Date(job.created).toLocaleString() : "—";
        const range = `${formatJobTime(job.start_s)}–${job.end_s != null ? formatJobTime(job.end_s) : "?"}`;
        const meta = [range, job.instrument, job.lai || "", job.edited ? t("jobHistoryEdited", "แก้ไขแล้ว") : ""]
          .filter(Boolean)
          .join(" · ");
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:8px">
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(job.filename || `#${job.id}`)}</div>
            <div style="font-size:11.5px;color:var(--text-2)">${escapeHtml(meta)}</div>
            <div style="font-size:11px;color:var(--text-3)">${escapeHtml(when)}</div>
          </div>
          <button type="button" class="btn btn-sm btn-danger" data-job-delete="${job.id}" data-i18n-title="btnDeleteJob" title="${escapeHtml(t("btnDeleteJob", "ลบงานนี้"))}">✕</button>
        </div>`;
      })
      .join("");
  } catch {
    list.innerHTML = `<p style="color:var(--text-3);font-size:12.5px;margin:0">${escapeHtml(
      t("jobHistoryError", "ไม่สามารถโหลดประวัติงานได้ในขณะนี้"),
    )}</p>`;
  }
}

function renderTabBookAndInspector(project: StudioProject): void {
  const tabEl = $("tabSheetContainer");
  const reviewEl = $("reviewSummary");
  if (!tabEl) return;

  const doc = buildExportDoc(project);
  const sheet = doc.sheet;

  if (reviewEl) {
    const unsureCount = sheet.notes.filter((n) => isUnsure(n)).length;
    const offScaleCount = sheet.notes.filter((n) => !n.inScale).length;
    const legatoUnsureCount = sheet.notes.filter((n) => isLegatoUnsure(n)).length;
    reviewEl.innerHTML = `<span class="badge">${sheet.notes.length} โน้ต</span>` +
      (unsureCount ? `<span class="badge warn">ไม่แน่ใจ ${unsureCount}</span>` : "") +
      (offScaleCount ? `<span class="badge warn">นอกสเกล ${offScaleCount}</span>` : "") +
      (legatoUnsureCount ? `<span class="badge warn">เทคนิคไม่แน่ใจ ${legatoUnsureCount}</span>` : "");
  }

  renderDoc(tabEl, doc, { selected: selectedTabNoteIdx, tabOnly: scoreTabOnly });
  $("btnTabStyleStd")?.classList.toggle("active", scoreTabOnly);
  $("btnTabStyleStd")?.setAttribute("aria-pressed", String(scoreTabOnly));
  $("btnTabStyleFull")?.classList.toggle("active", !scoreTabOnly);
  $("btnTabStyleFull")?.setAttribute("aria-pressed", String(!scoreTabOnly));
  renderNoteInspector(project, sheet);
}

function renderNoteInspector(project: StudioProject, sheet: Sheet): void {
  const dock = $("dock");
  const insp = $("inspector");
  if (!dock || !insp) return;

  if (selectedTabNoteIdx === null || !sheet.notes[selectedTabNoteIdx]) {
    dock.hidden = true;
    dock.classList.add("collapsed");
    renderInspector(insp, null);
    return;
  }

  const note = sheet.notes[selectedTabNoteIdx];
  const info = resolveTuningInfo(project);
  const profile = PROFILES[info.profileId] ?? PROFILES.phin;
  dock.hidden = false;
  dock.classList.remove("collapsed");

  const summary = $("dockSummary");
  if (summary) {
    summary.textContent = `โน้ต #${selectedTabNoteIdx + 1} / ${sheet.notes.length}`;
  }

  const commitSheet = (mutator: (s: Sheet) => void, op?: "pitch" | "tag" | "position" | "string" | "move") => {
    pushUndoSnapshot();
    mutator(sheet);
    // Re-map through the NoteMapper so Thai syllables, bars, string hints and
    // Free-Time lines stay valid after an Inspector edit.
    const events: PitchContourEvent[] = sheet.notes.map((n) => ({
      start_ms: n.start_ms,
      end_ms: n.end_ms,
      midi_pitch: n.midi,
      confidence: n.confidence ?? 1,
      legato_marker: n.tag,
      legato_confidence: n.legatoConfidence ?? null,
      legato_source: n.legatoSource ?? null,
      string_hint: n.string ?? null,
    }));
    const remapped = mapSheet(events, {
      profile,
      lai: info.lai,
      tuning: info.tuningKey,
      // project.bpm === 0 means Free-Time: keep it free instead of forcing 108.
      bpm: project.bpm > 0 ? project.bpm : null,
    });
    Object.assign(sheet, remapped);
    project.sheet = sheet;

    // Merge the rebuilt items back in the old order so chord items survive.
    const oldItems = [...project.compositionItems];
    const rebuilt = sheetToCompositionItems(sheet);
    const rebuiltNotes = rebuilt.filter((it) => it.type !== "chord");
    const merged: CompositionItem[] = [];
    let noteCursor = 0;
    for (const item of oldItems) {
      if (item.type === "chord") merged.push(item);
      else if (rebuiltNotes[noteCursor]) merged.push(rebuiltNotes[noteCursor++]);
    }
    while (noteCursor < rebuiltNotes.length) merged.push(rebuiltNotes[noteCursor++]);
    project.compositionItems = merged;

    if (op && selectedTabNoteIdx !== null) {
      tabEditor.ops.push({
        op,
        index: selectedTabNoteIdx,
        after: sheet.notes[selectedTabNoteIdx]?.midi,
        t: Math.round(performance.now()),
      });
    }
    persistState();
    renderScoreView();
  };

  renderInspector(insp, {
    note,
    hint: null,
    total: sheet.notes.length,
    sheet,
    profile,
    tuning: info.tuningKey,
    act: {
      pitch: (midi) =>
        commitSheet((s) => {
          s.notes[selectedTabNoteIdx!].midi = midi;
          const mapped = mapSheet(
            s.notes.map((n, i) => ({
              id: i,
              start_ms: n.start_ms,
              end_ms: n.end_ms,
              midi_pitch: n.midi,
              legato_marker: n.tag,
              confidence: 1,
            })),
            { profile, lai: info.lai, tuning: info.tuningKey, bpm: project.bpm || 108 },
          );
          Object.assign(s, mapped);
        }, "pitch"),
      position: (stringNo, midi) =>
        commitSheet((s) => {
          const target = s.notes[selectedTabNoteIdx!];
          target.midi = midi;
          target.string = stringNo;
          const opens = openStrings(profile, info.tuningKey);
          const openMidi = opens[stringNo - 1];
          if (typeof openMidi === "number") target.fret = Math.max(0, midi - openMidi);
        }, "position"),
      string: (stringNo) =>
        commitSheet((s) => {
          const target = s.notes[selectedTabNoteIdx!];
          if (stringNo === null) {
            target.string = null;
            target.fret = null;
          } else {
            const opens = openStrings(profile, info.tuningKey);
            const openMidi = opens[stringNo - 1];
            if (typeof openMidi === "number" && target.midi >= openMidi) {
              target.string = stringNo;
              target.fret = target.midi - openMidi;
            }
          }
        }, "string"),
      tag: (tag) =>
        commitSheet((s) => {
          const target = s.notes[selectedTabNoteIdx!];
          target.tag = tag;
          // A hand-typed technique is authoritative, not an AI guess.
          target.legatoSource = "user";
          target.legatoConfidence = 1;
          const marks = target.octave > 0 ? "'".repeat(target.octave) : ",".repeat(-target.octave);
          target.text = target.syllable + marks + (tag ? `(${tag})` : "");
        }, "tag"),
      nudge: (ms) =>
        commitSheet((s) => {
          const tNote = s.notes[selectedTabNoteIdx!];
          tNote.start_ms = Math.max(0, tNote.start_ms + ms);
          tNote.end_ms = Math.max(tNote.start_ms + 80, tNote.end_ms + ms);
        }, "move"),
      remove: () => {
        if (selectedTabNoteIdx === null) return;
        const removeIdx = selectedTabNoteIdx;
        selectedTabNoteIdx = sheet.notes.length > 1 ? Math.max(0, removeIdx - 1) : null;
        commitSheet((s) => {
          s.notes.splice(removeIdx, 1);
          s.notes.forEach((n, idx) => {
            n.index = idx;
          });
        }, "pitch");
      },
      play: () => audioEngine.playNote(note.midi, 0.45, project.instrument),
      step: (delta) => {
        if (selectedTabNoteIdx === null) return;
        selectedTabNoteIdx = Math.max(0, Math.min(sheet.notes.length - 1, selectedTabNoteIdx + delta));
        renderScoreView();
      },
      insertAfter: () =>
        commitSheet((s) => {
          const cur = s.notes[selectedTabNoteIdx!];
          const clone = { ...cur, index: cur.index + 1, start_ms: cur.end_ms + 20, end_ms: cur.end_ms + 420 };
          s.notes.splice(selectedTabNoteIdx! + 1, 0, clone);
          s.notes.forEach((n, idx) => {
            n.index = idx;
          });
          selectedTabNoteIdx = selectedTabNoteIdx! + 1;
        }),
      close: () => {
        selectedTabNoteIdx = null;
        renderScoreView();
      },
    },
  });
}

function renderScoreView(): void {
  const project = getActiveProject();
  const keySel = $<HTMLSelectElement>("scoreKeySelect");
  if (keySel) keySel.value = project.musicalKey;
  const durSel = $<HTMLSelectElement>("scoreDurationSelect");
  if (durSel) durSel.value = String(ui.scoreDuration);
  const filterSel = $<HTMLSelectElement>("scoreViewFilter");
  if (filterSel) filterSel.value = ui.scoreViewFilter;
  const zoomVal = $("scoreZoomVal");
  if (zoomVal) zoomVal.textContent = `${ui.scoreZoom}%`;
  const tunSel = $<HTMLSelectElement>("phinTuningSelect");
  if (tunSel) tunSel.value = ui.phinTuning;
  const lockSel = $<HTMLSelectElement>("scaleLockSelect");
  if (lockSel) lockSel.value = ui.scaleLock;

  scoreEditor.renderUnifiedScore({
    project,
    ui,
    t,
    onDeleteItem: (id) => {
      pushUndoSnapshot();
      project.compositionItems = project.compositionItems.filter((it) => it.id !== id);
      project.sheet = null;
      persistState();
      renderScoreView();
    },
    onAuditionItem: (item) => {
      if (item.type === "chord") audioEngine.playChord(item.chord, 0.7, project.instrument);
      else if (item.type === "note") audioEngine.playNote(item.midi, 0.45, project.instrument);
    },
    onFretClick: (pos) => {
      const tuning = scoreEditor.PHIN_TUNINGS[ui.phinTuning] ?? scoreEditor.PHIN_TUNINGS.Am;
      const midi = tuning.strings[pos.stringIdx] + pos.fret;
      audioEngine.playNote(midi, 0.45, project.instrument);
      const live = $("noteInspectorLive");
      if (live) {
        live.textContent = `${scoreEditor.midiToThaiNote(midi)} (${scoreEditor.midiToName(midi)}) · S${pos.stringIdx + 1} F${pos.fret}`;
      }
      pushUndoSnapshot();
      project.compositionItems.push({
        id: scoreEditor.uid(),
        type: "note",
        midi,
        dur: ui.scoreDuration,
        stringIdx: pos.stringIdx,
        fret: pos.fret,
      });
      project.sheet = null;
      persistState();
      renderScoreView();
    },
  });

  renderTabBookAndInspector(project);
  void syncScoreAudioBar(project);
}

interface ScoreAudioClipRef {
  mediaId: string;
  label: string;
  trimStart: number;
  duration: number;
}

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function getProjectAudioClips(project: StudioProject): ScoreAudioClipRef[] {
  const raw: (ScoreAudioClipRef & { isDemucs: boolean; order: number })[] = [];
  const seen = new Set<string>();
  let order = 0;
  for (const layer of project.layers) {
    for (const clip of layer.clips) {
      if (!clip.mediaId || seen.has(clip.mediaId)) continue;
      seen.add(clip.mediaId);
      const isDemucs = /demucs|แยกเสียง/i.test(layer.name) || /demucs|แยกเสียง/i.test(clip.name);
      const prefix = isDemucs ? "เสียงแยกพิณ" : "เสียงจริง";
      raw.push({
        mediaId: clip.mediaId,
        label: `${prefix}: ${clip.name || layer.name}`,
        trimStart: Math.max(0, clip.trimStart || 0),
        duration: Math.max(0.5, clip.duration || 0),
        isDemucs,
        order: order++,
      });
    }
  }
  raw.sort((a, b) => {
    if (scoreAudioPreferredMediaId) {
      if (a.mediaId === scoreAudioPreferredMediaId && b.mediaId !== scoreAudioPreferredMediaId) return -1;
      if (b.mediaId === scoreAudioPreferredMediaId && a.mediaId !== scoreAudioPreferredMediaId) return 1;
    }
    if (a.isDemucs !== b.isDemucs) return a.isDemucs ? 1 : -1;
    return b.order - a.order;
  });
  return raw.map(({ mediaId, label, trimStart, duration }) => ({ mediaId, label, trimStart, duration }));
}

function updateScorePlayButtonLabels(): void {
  const sel = $<HTMLSelectElement>("scoreAudioSourceSelect");
  const isReal = Boolean(sel && sel.value && sel.value !== "synth" && !$("scoreAudioBar")?.classList.contains("hidden"));
  const topSpan = $("btnPlayScore")?.querySelector("span");
  if (topSpan) {
    topSpan.textContent = scorePlaying
      ? t("btnPause", "หยุดชั่วคราว")
      : isReal
        ? "เล่นเสียงจริง"
        : t("btnPlayScore", "เล่นโน้ต");
  }
  const barLbl = $("scoreAudioToggleLabel");
  if (barLbl) {
    barLbl.textContent = scorePlaying ? t("btnPause", "หยุดชั่วคราว") : isReal ? "เล่นเสียงจริง" : "เล่นโน้ต";
  }
}

async function ensureScoreAudioLoaded(mediaId: string): Promise<HTMLAudioElement | null> {
  const audioEl = $<HTMLAudioElement>("scoreRealAudioEl");
  if (!audioEl) return null;
  if (scoreAudioLoadedMediaId === mediaId && audioEl.src) return audioEl;
  const record = await storage.getMediaBlob(mediaId);
  if (!record?.blob) return null;
  if (scoreAudioObjectUrl) {
    try {
      URL.revokeObjectURL(scoreAudioObjectUrl);
    } catch {
      /* ignore */
    }
  }
  scoreAudioObjectUrl = URL.createObjectURL(record.blob);
  scoreAudioLoadedMediaId = mediaId;
  audioEl.src = scoreAudioObjectUrl;
  audioEl.load();
  return audioEl;
}

async function syncScoreAudioBar(project: StudioProject): Promise<void> {
  const bar = $("scoreAudioBar");
  const sel = $<HTMLSelectElement>("scoreAudioSourceSelect");
  if (!bar || !sel) return;

  if (scoreAudioProjectId !== project.id) {
    scoreAudioProjectId = project.id;
    scoreAudioSourceChoice = null;
  }

  const clips = getProjectAudioClips(project);
  if (!clips.length) {
    bar.classList.add("hidden");
    updateScorePlayButtonLabels();
    return;
  }

  bar.classList.remove("hidden");
  const validChoice: string =
    scoreAudioSourceChoice !== null &&
    (scoreAudioSourceChoice === "synth" || clips.some((c) => c.mediaId === scoreAudioSourceChoice))
      ? scoreAudioSourceChoice
      : clips[0].mediaId;

  const optsHtml =
    clips.map((c) => `<option value="${escapeHtml(c.mediaId)}">${escapeHtml(c.label)}</option>`).join("") +
    `<option value="synth">เสียงโน้ต (Synth)</option>`;
  if (sel.innerHTML !== optsHtml) sel.innerHTML = optsHtml;
  sel.value = validChoice;
  scoreAudioSourceChoice = validChoice;

  const seek = $<HTMLInputElement>("scoreAudioSeek");
  const timeEl = $("scoreAudioTime");
  const activeClip = clips.find((c) => c.mediaId === validChoice) ?? null;
  if (activeClip) {
    if (seek) seek.disabled = false;
    if (timeEl && !scorePlaying) {
      timeEl.textContent = `00:00 / ${formatMmSs(activeClip.duration)}`;
    }
    await ensureScoreAudioLoaded(activeClip.mediaId);
  } else {
    if (seek) {
      seek.value = "0";
      seek.disabled = true;
    }
    if (timeEl) timeEl.textContent = "Synth";
  }
  updateScorePlayButtonLabels();
}

function stopScorePlaybackAll(): void {
  scorePlaying = false;
  audioEngine.stopScorePlayback();
  if (scoreAudioRaf !== null) {
    window.cancelAnimationFrame(scoreAudioRaf);
    scoreAudioRaf = null;
  }
  const audioEl = $<HTMLAudioElement>("scoreRealAudioEl");
  if (audioEl && !audioEl.paused) {
    audioEl.pause();
  }
  scoreEditor.highlightPlaybackIndex(-1);
  const tabRoot = $("tabSheetContainer");
  if (tabRoot) setScorePlayhead(tabRoot, null);
  updateScorePlayButtonLabels();
}

async function playScorePlayback(toggleIfPlaying = false): Promise<void> {
  if (scorePlaying && toggleIfPlaying) {
    stopScorePlaybackAll();
    return;
  }
  stopScorePlaybackAll();
  const project = getActiveProject();
  const bpm = project.bpm > 0 ? project.bpm : 105;
  const beatMs = 60000 / bpm;
  let cursor = 0;
  const starts = project.compositionItems.map((item) => {
    const at = "startMs" in item && typeof item.startMs === "number" ? item.startMs : cursor;
    cursor = Math.max(cursor, at + (Number(item.dur) || 1) * beatMs);
    return at;
  });

  const clips = getProjectAudioClips(project);
  const chosen = scoreAudioSourceChoice ?? clips[0]?.mediaId ?? "synth";
  const activeClip = chosen !== "synth" ? clips.find((c) => c.mediaId === chosen) ?? null : null;

  if (activeClip) {
    const audioEl = await ensureScoreAudioLoaded(activeClip.mediaId);
    if (!audioEl) {
      showToast("ไม่พบไฟล์เสียงต้นฉบับในเครื่อง — สลับเล่นเสียงโน้ตแทน", { variant: "warn" });
    } else {
      const speed = Number($<HTMLSelectElement>("scoreAudioSpeed")?.value) || 1;
      audioEl.playbackRate = Math.max(0.5, Math.min(1.5, speed));
      const clipStart = activeClip.trimStart;
      const clipEnd = Math.min(
        Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : clipStart + activeClip.duration,
        clipStart + activeClip.duration,
      );
      const totalDur = Math.max(0.2, clipEnd - clipStart);
      if (audioEl.currentTime < clipStart || audioEl.currentTime >= clipEnd - 0.08) {
        audioEl.currentTime = clipStart;
      }
      scorePlaying = true;
      updateScorePlayButtonLabels();
      try {
        await audioEl.play();
      } catch {
        stopScorePlaybackAll();
        return;
      }
      const tick = (): void => {
        if (!scorePlaying || audioEl.paused) return;
        const relSec = Math.max(0, audioEl.currentTime - clipStart);
        const seek = $<HTMLInputElement>("scoreAudioSeek");
        if (seek) seek.value = String(Math.round(Math.min(1, relSec / totalDur) * 1000));
        const timeEl = $("scoreAudioTime");
        if (timeEl) timeEl.textContent = `${formatMmSs(relSec)} / ${formatMmSs(totalDur)}`;
        const relMs = relSec * 1000;
        const tabRoot = $("tabSheetContainer");
        if (tabRoot) setScorePlayhead(tabRoot, relMs);
        let activeIdx = -1;
        for (let i = 0; i < starts.length; i++) {
          if (starts[i] <= relMs) activeIdx = i;
          else break;
        }
        scoreEditor.highlightPlaybackIndex(activeIdx);
        if (audioEl.currentTime >= clipEnd) {
          audioEl.currentTime = clipStart;
          stopScorePlaybackAll();
          if (seek) seek.value = "0";
          if (timeEl) timeEl.textContent = `00:00 / ${formatMmSs(totalDur)}`;
          return;
        }
        scoreAudioRaf = window.requestAnimationFrame(tick);
      };
      scoreAudioRaf = window.requestAnimationFrame(tick);
      return;
    }
  }

  scorePlaying = true;
  updateScorePlayButtonLabels();
  audioEngine.playScoreSequence(
    project.compositionItems,
    project.bpm,
    project.instrument,
    (idx) => {
      scoreEditor.highlightPlaybackIndex(idx);
      const tabRoot = $("tabSheetContainer");
      if (tabRoot) setScorePlayhead(tabRoot, starts[idx] ?? 0);
    },
    () => {
      scorePlaying = false;
      scoreEditor.highlightPlaybackIndex(-1);
      const tabRoot = $("tabSheetContainer");
      if (tabRoot) setScorePlayhead(tabRoot, null);
      updateScorePlayButtonLabels();
    },
  );
}

function renderPublishView(): void {
  const project = getActiveProject();
  const fnInput = $<HTMLInputElement>("pubFileNameInput");
  if (fnInput && (!fnInput.value || ui.lastSyncedExportProjectId !== project.id)) {
    fnInput.value = safeFilename(project.title || "melody");
    ui.lastSyncedExportProjectId = project.id;
  }
  const kObj = scoreEditor.MUSICAL_KEYS[project.musicalKey] ?? scoreEditor.MUSICAL_KEYS.phin_pentatonic;
  if ($("pubSumTracks")) $("pubSumTracks")!.textContent = String(project.layers.length);
  if ($("pubSumNotes")) $("pubSumNotes")!.textContent = String(project.compositionItems.length);
  if ($("pubSumKey")) $("pubSumKey")!.textContent = t(kObj.labelKey, project.musicalKey);
  if ($("pubSumBpm")) $("pubSumBpm")!.textContent = `${project.bpm} BPM`;
}

function renderAuthUi(): void {
  const topBtn = $("authTopBtn");
  const signedView = $("authSignedView");
  const guestView = $("authGuestView");
  const nameEl = $("authProfileName");
  const metaEl = $("authProfileMeta");
  const hintEl = $("authHint");

  if (authState.signedIn) {
    if (topBtn) {
      const span = topBtn.querySelector("span");
      if (span) span.textContent = authState.name || authState.email || "Account";
    }
    signedView?.classList.remove("hidden");
    guestView?.classList.add("hidden");
    if (nameEl) nameEl.textContent = authState.name || authState.email || "Google User";
    if (metaEl) metaEl.textContent = authState.email || "";
    if (hintEl) hintEl.textContent = `เข้าสู่ระบบแล้ว (${authState.email || ""})`;
  } else {
    if (topBtn) {
      const span = topBtn.querySelector("span");
      if (span) span.textContent = t("btnLogin", "เข้าสู่ระบบ");
    }
    signedView?.classList.add("hidden");
    guestView?.classList.remove("hidden");
    if (hintEl) hintEl.textContent = "เข้าสู่ระบบ Google เพื่อใช้ AI ถอดโน้ตและซิงค์โปรเจกต์";
  }
}

function renderAll(): void {
  const project = getActiveProject();
  const studioKey = $<HTMLSelectElement>("studioKeySelect");
  if (studioKey) studioKey.value = project.musicalKey;
  const studioBpm = $<HTMLInputElement>("studioBpmInput");
  if (studioBpm && document.activeElement !== studioBpm) studioBpm.value = String(project.bpm);
  const studioInst = $<HTMLSelectElement>("studioInstSelect");
  if (studioInst) studioInst.value = project.instrument;

  renderHome();
  studioCtrl.renderStudio();
  renderScoreView();
  renderPublishView();
  renderAuthUi();
  updateTransportButtons();
  updateUndoButtons();
}

/* ------------------------------------------------------------------ */
/* Layer & Track Settings Modals                                      */
/* ------------------------------------------------------------------ */

function openEditLayerModal(layerId: string): void {
  const project = getActiveProject();
  const layer = project.layers.find((l) => l.id === layerId);
  if (!layer) return;
  ui.selectedLayerId = layer.id;
  ui.editLayerColor = layer.color;

  const nameIn = $<HTMLInputElement>("editLayerNameInput");
  if (nameIn) nameIn.value = layer.name;
  const chanSel = $<HTMLSelectElement>("editLayerChannelSelect");
  if (chanSel) chanSel.value = layer.channelMode;
  const waveSel = $<HTMLSelectElement>("editLayerWaveSelect");
  if (waveSel) waveSel.value = layer.waveMode;

  const swatches = $("editLayerSwatches");
  if (swatches) {
    swatches.innerHTML = LAYER_COLORS.map(
      (col) =>
        `<button type="button" class="swatch-dot${col === layer.color ? " active" : ""}" data-swatch="${col}" style="background:${col}" aria-label="${col}"></button>`,
    ).join("");
    swatches.querySelectorAll<HTMLButtonElement>("[data-swatch]").forEach((btn) => {
      btn.onclick = () => {
        ui.editLayerColor = btn.dataset.swatch || "#d4a857";
        swatches.querySelectorAll(".swatch-dot").forEach((d) => d.classList.remove("active"));
        btn.classList.add("active");
      };
    });
  }
  openModal("editLayerModal");
}

function openTrackSettingsModal(layerId: string, clipId: string): void {
  const project = getActiveProject();
  const layer = project.layers.find((l) => l.id === layerId);
  const clip = layer?.clips.find((c) => c.id === clipId);
  if (!layer || !clip) return;
  ui.selectedLayerId = layer.id;
  ui.selectedClipId = clip.id;

  const nameIn = $<HTMLInputElement>("trackSetNameInput");
  if (nameIn) nameIn.value = clip.name;
  const tagSel = $<HTMLSelectElement>("trackSetTagSelect");
  if (tagSel) tagSel.value = clip.tag || "";
  const layerSel = $<HTMLSelectElement>("trackSetLayerSelect");
  if (layerSel) {
    layerSel.innerHTML = project.layers
      .map((l) => `<option value="${escapeHtml(l.id)}"${l.id === layer.id ? " selected" : ""}>${escapeHtml(l.name)}</option>`)
      .join("");
  }
  const startIn = $<HTMLInputElement>("trackSetStartInput");
  if (startIn) startIn.value = String(clip.startSec);
  const durIn = $<HTMLInputElement>("trackSetDurInput");
  if (durIn) durIn.value = String(clip.duration);
  const gainIn = $<HTMLInputElement>("trackSetGainRange");
  if (gainIn) gainIn.value = String(clip.gain);
  const gainVal = $("trackSetGainVal");
  if (gainVal) gainVal.textContent = `${Math.round(clip.gain * 100)}%`;
  const fadeInChk = $<HTMLInputElement>("trackSetFadeInChk");
  if (fadeInChk) fadeInChk.checked = clip.fadeIn;
  const fadeOutChk = $<HTMLInputElement>("trackSetFadeOutChk");
  if (fadeOutChk) fadeOutChk.checked = clip.fadeOut;
  const collChk = $<HTMLInputElement>("trackCollPushChk");
  if (collChk) collChk.checked = state.prefs.sameLayerPushSnap;

  openModal("trackSettingsModal");
}

function openSwapLayerModal(): void {
  const project = getActiveProject();
  if (project.layers.length < 2) {
    showToast(t("toastNeedTwoLayers", "ต้องมีอย่างน้อย 2 เลเยอร์"), { variant: "warn" });
    return;
  }
  const srcSel = $<HTMLSelectElement>("swapSourceSelect");
  const tgtSel = $<HTMLSelectElement>("swapTargetSelect");
  const clipSel = $<HTMLSelectElement>("swapClipSelect");
  if (!srcSel || !tgtSel || !clipSel) return;

  srcSel.innerHTML = project.layers.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join("");
  tgtSel.innerHTML = project.layers.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join("");
  srcSel.value = ui.selectedLayerId || project.layers[0].id;
  tgtSel.value = project.layers.find((l) => l.id !== srcSel.value)?.id || project.layers[0].id;

  const populateClips = () => {
    const src = project.layers.find((l) => l.id === srcSel.value);
    clipSel.innerHTML = (src?.clips ?? [])
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${c.startSec}s)</option>`)
      .join("");
  };
  srcSel.onchange = populateClips;
  populateClips();
  openModal("swapLayerModal");
}

/* ------------------------------------------------------------------ */
/* Transcription + Demucs stem Layer integration                      */
/* ------------------------------------------------------------------ */

async function addAudioLayerToProject(
  project: StudioProject,
  name: string,
  blob: Blob,
  opts: { instrument?: StudioInstrument; color?: string } = {},
): Promise<void> {
  const mediaId = defaultMakeId("med");
  await storage.saveMediaBlob(mediaId, blob, { name, mimeType: blob.type || "audio/wav", kind: "audio" });
  const decoded = await audioEngine.registerDecodedAudioBlob(mediaId, blob);
  const duration = decoded ? Math.max(1.5, Math.min(60, decoded.duration)) : 8;
  const peaks = decoded ? decoded.peaks : makeWavePeaks(name.length * 17, 48);

  const newLayer: StudioLayer = {
    id: defaultMakeId("lyr"),
    name: name.slice(0, 32),
    color: opts.color ?? LAYER_COLORS[project.layers.length % LAYER_COLORS.length],
    instrument: opts.instrument ?? project.instrument ?? "phin",
    volume: 0.9,
    muted: false,
    solo: false,
    channelMode: "stereo",
    waveMode: "wave",
    missingMedia: false,
    clips: [
      {
        id: defaultMakeId("clp"),
        name: name.slice(0, 28),
        startSec: 0,
        duration: Number(duration.toFixed(2)),
        trimStart: 0,
        gain: 1,
        stretchRate: 1,
        fadeIn: false,
        fadeOut: false,
        mediaId,
        peaks,
        synthNotes: null,
      },
    ],
  };
  project.layers.push(newLayer);
  ui.selectedLayerId = newLayer.id;
  ui.selectedClipId = newLayer.clips[0].id;
}

function applyTranscriptionToProject(
  project: StudioProject,
  res: backend.TranscriptionJobResult | backend.YoutubeImportResult,
  instrument: string,
  lai: string,
  tuning: string,
  sourceName?: string,
): void {
  const profileId = instrument === "guitar" ? "guitar" : "phin";
  const profile = PROFILES[profileId] ?? PROFILES.phin;
  const sheet = mapSheet(res.result.events, {
    profile,
    lai: lai || profile.default_lai,
    tuning: tuning || undefined,
    bpm: res.result.estimated_bpm || project.bpm || 108,
  });
  const cleanedTitle = (sourceName || "").replace(/\.[a-z0-9]{2,5}$/i, "").trim();
  if (cleanedTitle) {
    project.title = cleanedTitle.slice(0, 64);
  }
  project.instrument = profileId;
  project.lai = lai || profile.default_lai;
  project.tuning = tuning || profile.lai[project.lai]?.tuning;
  project.strings = openStrings(profile, project.tuning || "yai").length;
  if (res.result.estimated_bpm) project.bpm = Math.round(res.result.estimated_bpm);
  project.sheet = sheet;
  project.compositionItems = sheetToCompositionItems(sheet);
  if (res.jobId) project.lastJobId = res.jobId;

  lastTranscriptionResult = res.result;
  if (res.sha) lastAudioSha = res.sha;
  selectedTabNoteIdx = null;
}

async function runUploadConfirm(): Promise<void> {
  const pending = ui.pendingUpload;
  if (!pending) {
    showToast(t("upNoFileSelected", "กรุณาเลือกไฟล์หรือตรวจสอบลิงก์ก่อน"), { variant: "warn" });
    return;
  }

  const dest = document.querySelector<HTMLInputElement>('input[name="uploadDest"]:checked')?.value || "studio";
  const project = getActiveProject();
  const consentAudio = Boolean($<HTMLInputElement>("consentAudio")?.checked);
  const consentStore = Boolean($<HTMLInputElement>("consentStoreAudio")?.checked);
  const useLocalOnnx = Boolean($<HTMLInputElement>("upTranscribeLocalChk")?.checked);
  const instrument = ($<HTMLSelectElement>("upInstrumentSelect")?.value || project.instrument || "phin") as StudioInstrument;
  const lai = $<HTMLSelectElement>("upLaiSelect")?.value || "yai";
  const tuning = $<HTMLSelectElement>("upTuningSelect")?.value || "yai";
  const separation = $<HTMLSelectElement>("upSeparationSelect")?.value || "auto";

  if (dest === "score" && !useLocalOnnx && !consentAudio) {
    showToast("กรุณาติ๊กยินยอมส่งเสียงไปประมวลผลก่อนถอดโน้ต", { variant: "warn" });
    return;
  }

  pushUndoSnapshot();

  if (pending.kind === "link" && pending.url) {
    const start = Math.max(0, Number($<HTMLInputElement>("upRangeStart")?.value) || 0);
    const end = Math.max(start + 2, Number($<HTMLInputElement>("upRangeEnd")?.value) || 30);
    const yt = parseYouTubeLink(pending.url);
    project.refVideo = {
      type: "link",
      platform: pending.platform || "YouTube",
      title: pending.name,
      url: pending.url,
      embedUrl: yt.ok ? yt.value.embedUrl : pending.embedUrl,
      startSec: start,
      endSec: end,
    };
    project.videoHidden = false;

    if (dest === "score") {
      try {
        showToast("กำลังนำเข้าและถอดโน้ตจาก YouTube...");
        const res = await backend.submitYoutubeImport(pending.url, {
          start,
          end,
          instrument,
          lai,
          tuning,
          separation,
          displayFilename: pending.name,
          consentAudio,
          consentStoreAudio: consentStore,
          onStatus: (st) => {
            if ($("footerStatusText")) $("footerStatusText")!.textContent = st.step_th || st.status;
          },
        });
        applyTranscriptionToProject(project, res, instrument, lai, tuning, pending.name);
        scoreAudioSourceChoice = null;
        if (res.separatedAudio) {
          await addAudioLayerToProject(project, "แยกเสียงพิณ (Demucs)", res.separatedAudio, {
            instrument,
            color: "#6bc28c",
          });
        }
        closeModal("uploadModal");
        persistState();
        switchTab("score");
        showToast(t("scoreAiComplete", "ถอดโน้ตเรียบร้อย"), { undoable: true });
      } catch (err) {
        showToast((err as Error).message, { variant: "danger" });
      }
      return;
    }

    // Add link placeholder layer in Studio
    project.layers.push({
      id: defaultMakeId("lyr"),
      name: pending.name.slice(0, 32),
      color: LAYER_COLORS[project.layers.length % LAYER_COLORS.length],
      instrument,
      volume: 0.9,
      muted: false,
      solo: false,
      channelMode: "stereo",
      waveMode: "wave",
      missingMedia: false,
      clips: [
        {
          id: defaultMakeId("clp"),
          name: pending.name.slice(0, 28),
          startSec: 0,
          duration: Math.min(45, end - start),
          trimStart: 0,
          gain: 1,
          stretchRate: 1,
          fadeIn: false,
          fadeOut: false,
          mediaId: null,
          peaks: makeWavePeaks(pending.name.length * 13, 48),
          synthNotes: [69, 72, 74, 76, 74, 72, 69],
        },
      ],
    });
    closeModal("uploadModal");
    persistState();
    switchTab("studio");
    showToast(t("toastImportOk"), { undoable: true });
    return;
  }

  // Local audio or video file
  if (pending.blob) {
    if (pending.blob instanceof File) lastUploadedFile = pending.blob;
    const mediaId = defaultMakeId("med");
    await storage.saveMediaBlob(mediaId, pending.blob, {
      name: pending.name,
      mimeType: pending.mimeType,
      kind: pending.kind === "video" ? "video" : "audio",
    });
    const decoded = await audioEngine.decodeMediaBlob(mediaId, pending.blob);
    if (pending.kind === "video") {
      project.refVideo = { type: "local", mediaId, title: pending.name, objectUrl: pending.objectUrl };
      project.videoHidden = false;
    }

    // Always add original media clip to Studio
    const dur = decoded ? Math.max(1.5, Math.min(45, decoded.duration)) : 8;
    project.layers.push({
      id: defaultMakeId("lyr"),
      name: pending.name.slice(0, 32),
      color: LAYER_COLORS[project.layers.length % LAYER_COLORS.length],
      instrument,
      volume: 0.9,
      muted: false,
      solo: false,
      channelMode: "stereo",
      waveMode: "wave",
      missingMedia: false,
      clips: [
        {
          id: defaultMakeId("clp"),
          name: pending.name.slice(0, 28),
          startSec: Number(ui.playheadSec.toFixed(1)),
          duration: Number(dur.toFixed(2)),
          trimStart: 0,
          gain: 1,
          stretchRate: 1,
          fadeIn: false,
          fadeOut: false,
          mediaId,
          peaks: decoded?.peaks ?? makeWavePeaks(pending.name.length * 19, 48),
          synthNotes: null,
        },
      ],
    });
    const addedLayer = project.layers[project.layers.length - 1];
    ui.selectedLayerId = addedLayer.id;
    ui.selectedClipId = addedLayer.clips[0].id;

    if (dest === "score") {
      if (!decoded?.buffer) {
        showToast("อ่านไฟล์เสียงนี้ไม่ได้ กรุณาลองไฟล์ .WAV หรือ .MP3", { variant: "danger" });
        return;
      }
      try {
        showToast(useLocalOnnx ? "กำลังถอดโน้ตบนเครื่อง (ONNX)..." : "กำลังส่งคิวถอดโน้ต...");
        const res = await backend.submitTranscriptionJob({
          buffer: decoded.buffer,
          filename: pending.name,
          start: 0,
          end: Math.min(decoded.duration, 45),
          instrument,
          lai,
          tuning,
          separation,
          consentAudio,
          consentStoreAudio: consentStore,
          useLocalOnnx,
          onStatus: (st) => {
            if ($("footerStatusText")) $("footerStatusText")!.textContent = st.step_th || st.status;
          },
          onLocalStep: (lbl) => {
            if ($("footerStatusText")) $("footerStatusText")!.textContent = lbl;
          },
        });
        applyTranscriptionToProject(project, res, instrument, lai, tuning, pending.name);
        scoreAudioPreferredMediaId = mediaId;
        scoreAudioSourceChoice = mediaId;
        if (res.separatedAudio) {
          await addAudioLayerToProject(project, "แยกเสียงพิณ (Demucs)", res.separatedAudio, {
            instrument,
            color: "#6bc28c",
          });
        }
        closeModal("uploadModal");
        persistState();
        switchTab("score");
        showToast(res.offline ? "ออฟไลน์: บันทึกลงคิวรอส่งแล้ว" : t("scoreAiComplete", "ถอดโน้ตเรียบร้อย"), {
          undoable: true,
        });
        return;
      } catch (err) {
        // Roll back the newly added Studio layer on failed transcription so no orphan layer is left behind.
        project.layers = project.layers.filter((l) => l.id !== addedLayer.id);
        ui.selectedLayerId = project.layers[0]?.id ?? null;
        ui.selectedClipId = project.layers[0]?.clips[0]?.id ?? null;
        const msg = (err as Error).message || "ถอดโน้ตไม่สำเร็จ";
        if (useLocalOnnx && /onnx|model|fetch|404|proto/i.test(msg)) {
          showToast("ไม่พบโมเดล ONNX บนเครื่องใน build นี้ — กรุณาปิดโหมดออฟไลน์และเข้าสู่ระบบเพื่อถอดผ่านเซิร์ฟเวอร์", {
            variant: "danger",
          });
        } else {
          showToast(msg, { variant: "danger" });
        }
        if ($("footerStatusText")) $("footerStatusText")!.textContent = t("footerReady", "พร้อมใช้งาน");
        return;
      }
    }
  }

  closeModal("uploadModal");
  persistState();
  switchTab("studio");
  showToast(t("toastImportOk"), { undoable: true });
}

async function transcribeSelectedClipFromStudio(consentConfirmed?: boolean): Promise<void> {
  const isConsentConfirmed = consentConfirmed === true;
  const project = getActiveProject();
  const layer = project.layers.find((l) => l.id === ui.selectedLayerId) ?? project.layers[0];
  const clip = layer?.clips.find((c) => c.id === ui.selectedClipId) ?? layer?.clips[0];
  if (!clip?.mediaId) {
    showToast("กรุณาเลือกคลิปที่มีไฟล์เสียงจริงก่อนส่งถอดโน้ต (หรืออัปโหลดไฟล์ใหม่)", { variant: "warn" });
    return;
  }
  const useLocalOnnx = Boolean($<HTMLInputElement>("upTranscribeLocalChk")?.checked);
  if (!useLocalOnnx && !authState.signedIn) {
    showToast("กรุณาเข้าสู่ระบบก่อนส่งถอดโน้ต", { variant: "warn" });
    openModal("authModal");
    return;
  }
  const consentOk = Boolean($<HTMLInputElement>("consentAudio")?.checked);
  if (!useLocalOnnx && !consentOk && !isConsentConfirmed) {
    openConfirmModal(
      "ยืนยันส่งคลิปนี้ไปถอดโน้ต?",
      `ระบบจะส่งเสียงคลิป "${clip.name}" ไปประมวลผลเป็นโน้ต 5 เส้นและแท็บพิณ (กดยืนยันเพื่อยินยอมส่งเสียงและเริ่มถอดโน้ตทันที)`,
      () => {
        const c = $<HTMLInputElement>("consentAudio");
        if (c) c.checked = true;
        void transcribeSelectedClipFromStudio(true);
      },
    );
    return;
  }
  const record = await storage.getMediaBlob(clip.mediaId);
  if (!record?.blob) {
    showToast("ไม่พบไฟล์เสียงต้นฉบับในเครื่อง", { variant: "warn" });
    return;
  }
  const decoded = await audioEngine.decodeMediaBlob(clip.mediaId, record.blob);
  if (!decoded) {
    showToast("อ่านไฟล์เสียงไม่สำเร็จ", { variant: "danger" });
    return;
  }
  const info = resolveTuningInfo(project);
  const btn = $<HTMLButtonElement>("btnTranscribeSelection");
  const prevBtnHtml = btn?.innerHTML ?? "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "กำลังถอดโน้ต...";
  }
  try {
    showToast(useLocalOnnx ? "กำลังถอดโน้ตบนเครื่อง (ONNX)..." : "กำลังส่งคิวถอดโน้ตจากคลิป...");
    const res = await backend.submitTranscriptionJob({
      buffer: decoded.buffer,
      filename: clip.name || "clip.wav",
      start: clip.trimStart || 0,
      end: Math.min(decoded.duration, (clip.trimStart || 0) + clip.duration),
      instrument: info.profileId,
      lai: info.lai,
      tuning: info.tuningKey,
      separation: $<HTMLSelectElement>("upSeparationSelect")?.value || "auto",
      consentAudio: consentOk || isConsentConfirmed,
      consentStoreAudio: Boolean($<HTMLInputElement>("consentStoreAudio")?.checked),
      useLocalOnnx,
      onStatus: (st) => {
        if ($("footerStatusText")) $("footerStatusText")!.textContent = st.step_th || st.status;
      },
      onLocalStep: (lbl) => {
        if ($("footerStatusText")) $("footerStatusText")!.textContent = lbl;
      },
    });
    pushUndoSnapshot();
    applyTranscriptionToProject(project, res, info.profileId, info.lai, info.tuningKey, clip.name);
    scoreAudioPreferredMediaId = clip.mediaId;
    scoreAudioSourceChoice = clip.mediaId;
    if (res.separatedAudio) {
      await addAudioLayerToProject(project, "แยกเสียงพิณ (Demucs)", res.separatedAudio, {
        instrument: project.instrument,
        color: "#6bc28c",
      });
    }
    persistState();
    switchTab("score");
    showToast(res.offline ? "ออฟไลน์: บันทึกลงคิวรอส่งแล้ว" : t("scoreAiComplete", "ถอดโน้ตจากคลิปเรียบร้อย"), {
      undoable: true,
    });
  } catch (err) {
    showToast((err as Error).message || "ถอดโน้ตไม่สำเร็จ", { variant: "danger" });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevBtnHtml;
    }
    if ($("footerStatusText")) $("footerStatusText")!.textContent = t("footerReady", "พร้อมใช้งาน");
  }
}

/* ------------------------------------------------------------------ */
/* Exports (WAV, MIDI, MusicXML, DOCX, PDF, SVG, TXT, JSON)           */
/* ------------------------------------------------------------------ */

async function executeExport(): Promise<void> {
  const project = getActiveProject();
  const fmt = $<HTMLSelectElement>("pubFormatSelect")?.value || "wav";
  const loud = Number($<HTMLSelectElement>("pubLoudSelect")?.value) || 0.85;
  const safeName = safeFilename($<HTMLInputElement>("pubFileNameInput")?.value || project.title || "melody");
  const doc = buildExportDoc(project);

  if (fmt === "wav") {
    await audioEngine.exportRealWav(project.layers, project.compositionItems, project.bpm, safeName, loud);
  } else if (fmt === "mid") {
    audioEngine.exportRealMidi(project.compositionItems, project.bpm, safeName);
  } else if (fmt === "musicxml") {
    const xml = toMusicXml(doc);
    download(new Blob([xml], { type: "application/vnd.recordare.musicxml+xml;charset=utf-8" }), `${safeName}.musicxml`);
  } else if (fmt === "docx") {
    const blob = await toDocx(doc);
    download(blob, `${safeName}.docx`);
  } else if (fmt === "pdf") {
    const printArea = $("printArea");
    if (printArea) {
      const dark = Boolean($<HTMLInputElement>("pdfThemeDark")?.checked);
      const thaiNotes = $<HTMLInputElement>("pdfShowThaiChk")?.checked ?? true;
      renderPrint(printArea, doc, { theme: dark ? "dark" : "light", thaiNotes });
      window.setTimeout(() => window.print(), 120);
    }
    return;
  } else if (fmt === "svg") {
    // Combine every TAB row (or the staff) and inline the styles so a single
    // standalone .svg file renders correctly offline.
    const tabRoot = $("tabSheetContainer");
    const rows = tabRoot ? [...tabRoot.querySelectorAll<SVGSVGElement>("svg.tabrow")] : [];
    const serializer = new XMLSerializer();
    const style = `<style>
      .tab-line,.staff-line{stroke:#777;stroke-width:1}
      .tab-num,.fret{fill:#222;font-family:monospace;font-size:11px;text-anchor:middle}
      .thai{fill:#111;font-family:sans-serif;font-size:12px;text-anchor:middle}
      .measure{stroke:#e0e0e0;stroke-width:1}
      text{fill:#111;font-family:sans-serif}
    </style>`;
    const body = rows.length
      ? rows.map((svg) => serializer.serializeToString(svg)).join("")
      : (() => {
          const svg = $("unifiedStaffSvg");
          return svg ? serializer.serializeToString(svg) : '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
        })();
    const xml = body.includes("xmlns=")
      ? body.replace(/(<svg\b[^>]*>)/, (m) => m.replace("<svg", `<svg xmlns="http://www.w3.org/2000/svg"`)).replace(/(<svg\b[^>]*>)/, `$1${style}`)
      : `<svg xmlns="http://www.w3.org/2000/svg">${style}${body}</svg>`;
    download(new Blob([xml], { type: "image/svg+xml" }), `${safeName}.svg`);
  } else if (fmt === "txt") {
    download(new Blob([toText(doc)], { type: "text/plain;charset=utf-8" }), `${safeName}.txt`);
  } else if (fmt === "json") {
    storage.exportSnapshotJson(state, `${safeName}.json`);
  }
  showToast(`${t("toastExportOk", "ส่งออกสำเร็จ")} (.${fmt})`);
}

/* ------------------------------------------------------------------ */
/* Recording, Mouse HUD, Preferences & Event Bindings                 */
/* ------------------------------------------------------------------ */

async function toggleRecordAudio(): Promise<void> {
  if (ui.isRecording && mediaRecorder) {
    mediaRecorder.stop();
    ui.isRecording = false;
    updateTransportButtons();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      const blob = new Blob(recordedChunks, { type: "audio/webm" });
      pushUndoSnapshot();
      await addAudioLayerToProject(getActiveProject(), "เสียงอัดใหม่ (Mic)", blob);
      persistState();
      studioCtrl.renderStudio();
      showToast(t("toastRecSaved", "บันทึกเสียงลงเลเยอร์ใหม่แล้ว"), { undoable: true });
    };
    mediaRecorder.start();
    ui.isRecording = true;
    updateTransportButtons();
  } catch {
    showToast(t("toastMicDenied", "ไม่สามารถเข้าถึงไมโครโฟนได้"), { variant: "danger" });
  }
}

function applyPrefsToUi(): void {
  document.body.classList.toggle("beginner-mode", Boolean(state.prefs.beginnerMode));
  const fretCard = $("fretboardCard");
  if (fretCard) fretCard.classList.toggle("hidden", !state.prefs.showFretboard);
  audioEngine.setSoundEnabled(state.prefs.soundEnabled);
  const hud = $("mousePosHud");
  if (hud) {
    hud.classList.toggle("hidden", !state.prefs.mouseHud);
    if (typeof state.prefs.mouseHudX === "number") {
      hud.style.left = `${state.prefs.mouseHudX}px`;
      hud.style.top = `${state.prefs.mouseHudY ?? 0}px`;
      hud.style.right = "auto";
      hud.style.bottom = "auto";
    }
  }

  const setChk = (id: string, value: boolean) => {
    const el = $<HTMLInputElement>(id);
    if (el) el.checked = value;
  };
  setChk("prefBeginnerChk", state.prefs.beginnerMode);
  setChk("prefMouseHudChk", state.prefs.mouseHud);
  setChk("prefSoundChk", state.prefs.soundEnabled);
  setChk("prefAutoSaveChk", state.prefs.autoSave);
  setChk("prefFretChk", state.prefs.showFretboard);

  if (state.prefs.mouseHud && !mouseHudMoveListener) {
    mouseHudMoveListener = (e: PointerEvent) => {
      const coords = $("mousePosCoords");
      if (coords) coords.textContent = `X: ${Math.round(e.clientX)} · Y: ${Math.round(e.clientY)}`;
    };
    window.addEventListener("pointermove", mouseHudMoveListener, { passive: true });
  } else if (!state.prefs.mouseHud && mouseHudMoveListener) {
    window.removeEventListener("pointermove", mouseHudMoveListener);
    mouseHudMoveListener = null;
  }
}

function syncUploadFilePreview(file: File, kind: "audio" | "video"): void {
  ui.pendingUpload = {
    kind,
    name: file.name,
    mimeType: file.type,
    blob: file,
    objectUrl: kind === "video" ? URL.createObjectURL(file) : undefined,
  };
  const box = $("uploadPreviewBox");
  if (box) {
    box.classList.remove("hidden");
    box.innerHTML = `<strong>${escapeHtml(file.name)}</strong> <span class="mono">(${(file.size / 1024).toFixed(1)} KB)</span>`;
  }
}

function bindEvents(): void {
  // Navigation tabs
  document.querySelectorAll<HTMLButtonElement>(".nav-tab, [data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = (btn.dataset.tab || btn.dataset.jumpTab) as WorkspaceTab | undefined;
      if (tab) switchTab(tab);
    });
  });
  $("brandHomeBtn")?.addEventListener("click", () => switchTab("home"));

  // Topbar actions
  $("btnPanicStopTop")?.addEventListener("click", () => {
    stopStudio();
    audioEngine.stopAllAudio();
    showToast(t("toastPanicStop", "หยุดเสียงทั้งหมดแล้ว"));
  });
  $("authTopBtn")?.addEventListener("click", () => openModal("authModal"));
  $("settingsTopBtn")?.addEventListener("click", () => {
    openModal("settingsModal");
    void renderJobHistory();
  });
  $("btnRefreshJobs")?.addEventListener("click", () => void renderJobHistory());
  $("footerShortcutsBtn")?.addEventListener("click", () => openModal("shortcutsModal"));
  $("btnOpenTabGuide")?.addEventListener("click", () => openTabGuideModal());

  // Language switcher
  $("langMenuBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    $("langDropdown")?.classList.toggle("hidden");
  });
  document.querySelectorAll<HTMLButtonElement>(".lang-option").forEach((opt) => {
    opt.addEventListener("click", async () => {
      const lang = (opt.dataset.lang || "th") as Lang;
      state.prefs.lang = lang;
      await setLang(lang);
      document.querySelectorAll<HTMLButtonElement>(".lang-option").forEach((b) => {
        b.classList.toggle("active", b === opt);
      });
      if ($("langBtnShort")) $("langBtnShort")!.textContent = LANG_LABELS[lang]?.short ?? lang.toUpperCase();
      $("langDropdown")?.classList.add("hidden");
      persistState();
      renderAll();
    });
  });

  // Modal close buttons & backdrop click
  document.querySelectorAll<HTMLElement>("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal!));
  });
  document.querySelectorAll<HTMLElement>(".modal-backdrop").forEach((bd) => {
    bd.addEventListener("click", (e) => {
      if (e.target === bd) closeModal(bd.id);
    });
  });

  // Home project cards & actions
  $("btnTryDemoHome")?.addEventListener("click", () => {
    switchTab("studio");
    $("btnStudioPlay")?.click();
  });
  $("btnNewProjectHome")?.addEventListener("click", () => {
    pushUndoSnapshot();
    const p: StudioProject = {
      id: defaultMakeId("proj"),
      title: `ลายพิณใหม่ #${state.projects.length + 1}`,
      composer: authState.name || "Melodify",
      lyrics: "",
      bpm: 108,
      musicalKey: "phin_pentatonic",
      instrument: "phin",
      lai: "yai",
      tuning: "yai",
      strings: 3,
      refVideo: null,
      updatedAt: Date.now(),
      layers: [
        {
          id: defaultMakeId("lyr"),
          name: "พิณอีสาน (Lead)",
          color: "#d4a857",
          instrument: "phin",
          volume: 0.88,
          muted: false,
          solo: false,
          channelMode: "stereo",
          waveMode: "wave",
          missingMedia: false,
          clips: [],
        },
      ],
      compositionItems: [],
    };
    state.projects.unshift(p);
    state.activeProjectId = p.id;
    persistState(true);
    switchTab("studio");
  });
  $("projectsGrid")?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-proj-action]");
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-open-proj]");
    const projId = btn?.dataset.projId || card?.dataset.openProj;
    if (!projId) return;
    state.activeProjectId = projId;
    selectedTabNoteIdx = null;
    persistState();
    switchTab((btn?.dataset.projAction as WorkspaceTab) || "studio");
  });

  // Upload modal
  document.querySelectorAll<HTMLElement>(".trigger-upload-modal").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = (btn.dataset.defaultTab || "audio") as "audio" | "video" | "link";
      ui.uploadTab = tab;
      document.querySelectorAll<HTMLElement>(".modal-tab-btn").forEach((tBtn) => {
        tBtn.classList.toggle("active", tBtn.dataset.uptab === tab);
      });
      ["audio", "video", "link"].forEach((k) => {
        $(`uploadPane-${k}`)?.classList.toggle("hidden", k !== tab);
      });
      openModal("uploadModal");
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".modal-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = (btn.dataset.uptab || "audio") as "audio" | "video" | "link";
      ui.uploadTab = tab;
      document.querySelectorAll<HTMLElement>(".modal-tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      ["audio", "video", "link"].forEach((k) => $(`uploadPane-${k}`)?.classList.toggle("hidden", k !== tab));
    });
  });
  $("btnPickAudioFile")?.addEventListener("click", () => $("uploadAudioInput")?.click());
  $("btnPickVideoFile")?.addEventListener("click", () => $("uploadVideoInput")?.click());
  $<HTMLInputElement>("uploadAudioInput")?.addEventListener("change", (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (f) syncUploadFilePreview(f, "audio");
  });
  $<HTMLInputElement>("uploadVideoInput")?.addEventListener("change", (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (f) syncUploadFilePreview(f, "video");
  });
  $("btnCheckUploadLink")?.addEventListener("click", async () => {
    const url = $<HTMLInputElement>("uploadLinkInput")?.value.trim() || "";
    const parsed = parseYouTubeLink(url);
    const box = $("uploadPreviewBox");
    if (!parsed.ok) {
      showToast(parsed.message, { variant: "warn" });
      return;
    }
    const canonicalUrl = `https://www.youtube.com/watch?v=${parsed.value.videoId}`;
    ui.pendingUpload = {
      kind: "link",
      name: `YouTube (${parsed.value.videoId})`,
      platform: "YouTube",
      url: canonicalUrl,
      embedUrl: parsed.value.embedUrl,
    };
    try {
      const meta = await backend.previewYoutube(canonicalUrl);
      if (meta.title) ui.pendingUpload.name = meta.title;
    } catch {
      /* optional preview */
    }
    if (box) {
      box.classList.remove("hidden");
      box.innerHTML = `<strong>${escapeHtml(ui.pendingUpload.name)}</strong>
        <div style="display:flex;gap:8px;margin-top:8px">
          <label>เริ่ม (วิ) <input id="upRangeStart" class="input mono" type="number" min="0" value="0" style="width:90px" /></label>
          <label>จบ (วิ) <input id="upRangeEnd" class="input mono" type="number" min="3" value="30" style="width:90px" /></label>
        </div>`;
    }
  });
  $("btnConfirmUpload")?.addEventListener("click", () => void runUploadConfirm());

  // Studio dropzone (click + drag-and-drop audio/video directly into Studio)
  const dropzone = $("studioDropzone");
  dropzone?.addEventListener("click", () => $("btnUploadTop")?.click());
  dropzone?.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
  dropzone?.addEventListener("drop", async (ev) => {
    ev.preventDefault();
    dropzone.classList.remove("drag-over");
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|mkv)$/i.test(file.name);
    const project = getActiveProject();
    pushUndoSnapshot();
    const mediaId = defaultMakeId("med");
    await storage.saveMediaBlob(mediaId, file, { name: file.name, mimeType: file.type, kind: isVideo ? "video" : "audio" });
    const decoded = await audioEngine.decodeMediaBlob(mediaId, file);
    if (isVideo) {
      project.refVideo = { type: "local", mediaId, title: file.name, objectUrl: URL.createObjectURL(file) };
      project.videoHidden = false;
    }
    const dur = decoded ? Math.max(1.5, Math.min(60, decoded.duration)) : 8;
    const newLayer: StudioLayer = {
      id: defaultMakeId("lyr"),
      name: file.name.slice(0, 32),
      color: LAYER_COLORS[project.layers.length % LAYER_COLORS.length],
      instrument: project.instrument || "phin",
      volume: 0.9,
      muted: false,
      solo: false,
      channelMode: "stereo",
      waveMode: "wave",
      missingMedia: false,
      clips: [
        {
          id: defaultMakeId("clp"),
          name: file.name.slice(0, 28),
          startSec: Number(ui.playheadSec.toFixed(1)),
          duration: Number(dur.toFixed(2)),
          trimStart: 0,
          gain: 1,
          stretchRate: 1,
          fadeIn: false,
          fadeOut: false,
          mediaId,
          peaks: decoded?.peaks ?? makeWavePeaks(file.name.length * 19, 48),
          synthNotes: null,
        },
      ],
    };
    project.layers.push(newLayer);
    ui.selectedLayerId = newLayer.id;
    ui.selectedClipId = newLayer.clips[0].id;
    persistState();
    studioCtrl.renderStudio();
    showToast(t("toastImportOk", "นำเข้าไฟล์ลง Studio แล้ว"), { undoable: true });
  });

  cassetteCtrl.init3DCassetteGestures();
  $("btnCassettePrev")?.addEventListener("click", () => cassetteCtrl.triggerCassetteSongSwitch(-1));
  $("btnCassetteNext")?.addEventListener("click", () => cassetteCtrl.triggerCassetteSongSwitch(1));
  const updateLoopRangeBadge = (): void => {
    const badge = $("loopRangeBadge");
    if (!badge) return;
    if (ui.loopEndSec > ui.loopStartSec + 0.1) {
      badge.textContent = `${ui.loopStartSec.toFixed(1)}s–${ui.loopEndSec.toFixed(1)}s`;
    } else {
      badge.textContent = "ทั้งเพลง";
    }
  };
  ui.loopStartSec = 0;
  ui.loopEndSec = 0;
  updateLoopRangeBadge();

  $("btnSetLoopA")?.addEventListener("click", () => {
    ui.loopStartSec = Number(ui.playheadSec.toFixed(2));
    if (ui.loopEndSec > 0 && ui.loopEndSec <= ui.loopStartSec + 0.1) ui.loopEndSec = 0;
    ui.loop = true;
    ui.practiceLoop = true;
    updateLoopRangeBadge();
    updateTransportButtons();
  });
  $("btnSetLoopB")?.addEventListener("click", () => {
    const b = Number(ui.playheadSec.toFixed(2));
    if (b <= ui.loopStartSec + 0.1) {
      showToast("จุด B ต้องอยู่หลังจุด A", { variant: "warn" });
      return;
    }
    ui.loopEndSec = b;
    ui.loop = true;
    ui.practiceLoop = true;
    updateLoopRangeBadge();
    updateTransportButtons();
  });
  $("btnClearLoopAB")?.addEventListener("click", () => {
    ui.loopStartSec = 0;
    ui.loopEndSec = 0;
    updateLoopRangeBadge();
  });

  $("btnStudioPlay")?.addEventListener("click", () => {
    if (ui.isPlayingStudio) {
      stopStudio();
      return;
    }
    const project = getActiveProject();
    const hasAB = ui.loop && ui.loopEndSec > ui.loopStartSec + 0.1;
    if (hasAB && (ui.playheadSec < ui.loopStartSec || ui.playheadSec >= ui.loopEndSec)) {
      ui.playheadSec = ui.loopStartSec;
    }
    ui.isPlayingStudio = true;
    ui.scrubSpeed = 0;
    updateTransportButtons();
    syncPracticeVideoElement("play", ui.playheadSec);
    audioEngine.startStudioPlayback({
      layers: project.layers,
      startSec: ui.playheadSec,
      totalSec: studioCtrl.getTimelineTotalSec(project),
      bpm: project.bpm,
      loop: ui.loop,
      loopStartSec: hasAB ? ui.loopStartSec : undefined,
      loopEndSec: hasAB ? ui.loopEndSec : undefined,
      click: ui.click,
      instrument: project.instrument,
      refVideo: project.refVideo,
      onTick: (sec) => {
        ui.playheadSec = sec;
        studioCtrl.updatePlayheadVisual(project);
        syncPracticeVideoElement("seek", sec);
        // Keep the TAB playhead in sync with Studio playback (latency-aware).
        const tabRoot = $("tabSheetContainer");
        if (tabRoot) setScorePlayhead(tabRoot, (sec + ui.latencyOffsetMs / 1000) * 1000);
      },
      onEnd: () => {
        syncPracticeVideoElement("pause");
        ui.isPlayingStudio = false;
        updateTransportButtons();
      },
    });
  });
  $("btnStudioStop")?.addEventListener("click", () => {
    stopStudio();
    ui.playheadSec = 0;
    syncPracticeVideoElement("seek", 0);
    studioCtrl.updatePlayheadVisual();
  });
  $("btnStudioRew")?.addEventListener("click", () => cassetteCtrl.cycleScrubSpeed(-1));
  $("btnStudioFf")?.addEventListener("click", () => cassetteCtrl.cycleScrubSpeed(1));
  $("btnStudioRec")?.addEventListener("click", () => void toggleRecordAudio());
  $("btnTranscribeSelection")?.addEventListener("click", () => void transcribeSelectedClipFromStudio());

  // Practice Speed / Loop / Latency
  const speedEl = $<HTMLInputElement>("practiceSpeed");
  const syncPracticeSpeed = (rate: number): void => {
    ui.practiceSpeed = rate;
    audioEngine.setPlaybackRate(rate);
    syncPracticeVideoElement("seek");
    if ($("practiceSpeedVal")) $("practiceSpeedVal")!.textContent = `${rate.toFixed(2)}×`;
  };
  speedEl?.addEventListener("input", (ev) => {
    syncPracticeSpeed(Number((ev.target as HTMLInputElement).value) || 1);
  });
  if (speedEl) speedEl.value = String(ui.practiceSpeed);
  syncPracticeSpeed(ui.practiceSpeed);
  $<HTMLInputElement>("practiceLoop")?.addEventListener("change", (ev) => {
    ui.practiceLoop = (ev.target as HTMLInputElement).checked;
    ui.loop = ui.practiceLoop;
    updateTransportButtons();
  });
  const setLatency = (next: number) => {
    ui.latencyOffsetMs = clampLatency(next);
    saveLatencyMs(ui.latencyOffsetMs);
    if ($("latencyVal")) $("latencyVal")!.textContent = `${ui.latencyOffsetMs} ms`;
  };
  $("latencyDown")?.addEventListener("click", () => setLatency(ui.latencyOffsetMs - LATENCY_STEP_MS));
  $("latencyUp")?.addEventListener("click", () => setLatency(ui.latencyOffsetMs + LATENCY_STEP_MS));
  $("latencyReset")?.addEventListener("click", () => setLatency(defaultLatencyMs(null)));
  if ($("latencyVal")) $("latencyVal")!.textContent = `${ui.latencyOffsetMs} ms`;

  // Studio BPM, Key, Instrument & EQ
  $<HTMLSelectElement>("studioKeySelect")?.addEventListener("change", (ev) => {
    const p = getActiveProject();
    p.musicalKey = (ev.target as HTMLSelectElement).value as MusicalKeyId;
    persistState();
    renderScoreView();
  });
  $<HTMLInputElement>("studioBpmInput")?.addEventListener("change", (ev) => {
    const p = getActiveProject();
    p.bpm = Math.max(40, Math.min(240, Number((ev.target as HTMLInputElement).value) || 108));
    p.sheet = null;
    persistState();
    renderAll();
  });
  $("btnTapBpm")?.addEventListener("click", () => {
    const now = performance.now();
    ui.tapTimes = [...ui.tapTimes.filter((x) => now - x < 2400), now];
    if (ui.tapTimes.length >= 2) {
      const diffs = ui.tapTimes.slice(1).map((x, i) => x - ui.tapTimes[i]);
      const avg = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const p = getActiveProject();
      p.bpm = Math.max(40, Math.min(220, Math.round(60000 / avg)));
      persistState();
      renderAll();
    }
  });
  $<HTMLSelectElement>("studioInstSelect")?.addEventListener("change", (ev) => {
    const p = getActiveProject();
    p.instrument = (ev.target as HTMLSelectElement).value as StudioInstrument;
    persistState();
    renderAll();
  });

  // EQ Drawer & More Tools Popover
  $("btnStudioEq")?.addEventListener("click", () => {
    ui.showEq = !ui.showEq;
    persistState();
    studioCtrl.renderStudio();
  });
  const syncEq = () => {
    const low = Number($<HTMLInputElement>("eqLowRange")?.value) || 0;
    const mid = Number($<HTMLInputElement>("eqMidRange")?.value) || 0;
    const high = Number($<HTMLInputElement>("eqHighRange")?.value) || 0;
    const pitch = Number($<HTMLInputElement>("eqPitchRange")?.value) || 0;
    // Parse 0 as a real mute instead of falling back to 82 %.
    const rawVol = Number($<HTMLInputElement>("masterVolRange")?.value);
    const vol = Number.isFinite(rawVol) ? rawVol : 0.82;
    state.eq = { low, mid, high, pitch };
    state.masterVol = vol;
    audioEngine.setEq(low, mid, high);
    audioEngine.setPitchShift(pitch);
    audioEngine.setMasterVolume(vol);
    if ($("eqLowVal")) $("eqLowVal")!.textContent = `${low} dB`;
    if ($("eqMidVal")) $("eqMidVal")!.textContent = `${mid} dB`;
    if ($("eqHighVal")) $("eqHighVal")!.textContent = `${high} dB`;
    if ($("eqPitchVal")) $("eqPitchVal")!.textContent = `${pitch} st`;
    if ($("masterVolVal")) $("masterVolVal")!.textContent = `${Math.round(vol * 100)}%`;
    persistState();
  };
  ["eqLowRange", "eqMidRange", "eqHighRange", "eqPitchRange", "masterVolRange"].forEach((id) => {
    $(id)?.addEventListener("input", syncEq);
  });
  $("btnEqReset")?.addEventListener("click", () => {
    ["eqLowRange", "eqMidRange", "eqHighRange", "eqPitchRange"].forEach((id) => {
      const el = $<HTMLInputElement>(id);
      if (el) el.value = "0";
    });
    syncEq();
  });
  // Restore the persisted EQ / master volume into the sliders at boot.
  const setRange = (id: string, value: number) => {
    const el = $<HTMLInputElement>(id);
    if (el) el.value = String(value);
  };
  setRange("eqLowRange", state.eq.low);
  setRange("eqMidRange", state.eq.mid);
  setRange("eqHighRange", state.eq.high);
  setRange("eqPitchRange", state.eq.pitch);
  setRange("masterVolRange", state.masterVol);
  syncEq();

  $("btnMoreStudioTools")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("moreToolsPopover");
    if (!pop) return;
    const hidden = pop.classList.toggle("hidden");
    $("btnMoreStudioTools")?.setAttribute("aria-expanded", String(!hidden));
  });
  $("btnCloseMoreTools")?.addEventListener("click", closePopovers);

  // Studio Clip & Layer buttons
  $("btnStudioSplit")?.addEventListener("click", () => studioCtrl.splitActiveClip());
  $("btnStudioJoin")?.addEventListener("click", () => studioCtrl.joinClipsOnSelectedLayer());
  $("btnStudioTrim")?.addEventListener("click", () => studioCtrl.applyClipTransform("trim" as ClipTransformKind));
  $("btnStudioFade")?.addEventListener("click", () => studioCtrl.applyClipTransform("fade" as ClipTransformKind));
  $("btnStudioNorm")?.addEventListener("click", async () => {
    const project = getActiveProject();
    const layer = project.layers.find((l) => l.id === ui.selectedLayerId);
    const clip = layer?.clips.find((c) => c.id === ui.selectedClipId);
    if (layer && clip) {
      let mediaId = clip.mediaId;
      if (!mediaId && clip.synthNotes?.length) {
        const bakedId = defaultMakeId("med");
        const baked = await audioEngine.renderSynthClipToMedia(bakedId, clip.synthNotes, clip.duration, layer.instrument);
        if (baked) {
          await storage.saveMediaBlob(bakedId, baked.blob, { name: clip.name, mimeType: "audio/wav", kind: "audio" });
          clip.mediaId = bakedId;
          mediaId = bakedId;
        }
      }
      if (mediaId) {
        const res = await audioEngine.applyRealClipFx(mediaId, "normalize");
        if (res.ok && res.newMediaId && res.blob) {
          pushUndoSnapshot();
          await storage.saveMediaBlob(res.newMediaId, res.blob, { name: clip.name, kind: "audio" });
          clip.mediaId = res.newMediaId;
          if (res.peaks) clip.peaks = res.peaks;
          if (res.duration) clip.duration = Number(res.duration.toFixed(2));
          clip.fxTag = "NORMALIZE";
          persistState();
          studioCtrl.renderStudio();
          showToast("Normalize คลิปแล้ว", { undoable: true });
          return;
        }
      }
    }
    studioCtrl.applyClipTransform("normalize" as ClipTransformKind);
  });
  $("btnStretchMinus")?.addEventListener("click", () => studioCtrl.stretchSelectedClip(0.9));
  $("btnStretchPlus")?.addEventListener("click", () => studioCtrl.stretchSelectedClip(1.1));
  $("btnStretchReset")?.addEventListener("click", () => studioCtrl.stretchSelectedClip(0));
  $("btnEdgeTrim")?.addEventListener("click", () => {
    ui.clipEdgeMode = "trim";
    studioCtrl.renderStudio();
  });
  $("btnEdgeStretch")?.addEventListener("click", () => {
    ui.clipEdgeMode = "stretch";
    studioCtrl.renderStudio();
  });

  $("btnAddLayer")?.addEventListener("click", () => studioCtrl.addTrackLayer());
  $("btnDupLayer")?.addEventListener("click", () => studioCtrl.duplicateSelectedLayer());
  $("btnMoveLayerUp")?.addEventListener("click", () => studioCtrl.moveTrackLayer(-1));
  $("btnMoveLayerDown")?.addEventListener("click", () => studioCtrl.moveTrackLayer(1));
  $("btnDelLayer")?.addEventListener("click", () => studioCtrl.deleteSelectedLayer());
  $("btnEditSelectedLayer")?.addEventListener("click", () => {
    if (ui.selectedLayerId) openEditLayerModal(ui.selectedLayerId);
  });
  $("btnTrackSettings")?.addEventListener("click", () => {
    if (ui.selectedLayerId && ui.selectedClipId) openTrackSettingsModal(ui.selectedLayerId, ui.selectedClipId);
  });
  $("btnSwapLayer")?.addEventListener("click", openSwapLayerModal);

  const moveSelectedClipToAdjacentLayer = (delta: number): void => {
    const project = getActiveProject();
    const idx = project.layers.findIndex((l) => l.id === ui.selectedLayerId);
    if (idx < 0 || !ui.selectedClipId) return;
    const target = project.layers[idx + delta];
    if (!target) {
      showToast(t("toastNoAdjacentLayer", "ไม่มีเลเยอร์ให้ย้ายไปในทิศทางนี้"), { variant: "warn" });
      return;
    }
    pushUndoSnapshot();
    studioCtrl.moveClipToLayer(project.layers[idx].id, ui.selectedClipId, target.id, undefined, true);
    closeModal("trackSettingsModal");
    persistState();
    studioCtrl.renderStudio();
    showToast(t("toastTrackMoved", "ย้ายแทร็กไปยังเลเยอร์ใหม่แล้ว"), { undoable: true });
  };
  $("btnTrackMoveUp")?.addEventListener("click", () => moveSelectedClipToAdjacentLayer(-1));
  $("btnTrackMoveDown")?.addEventListener("click", () => moveSelectedClipToAdjacentLayer(1));
  $<HTMLInputElement>("trackSetGainRange")?.addEventListener("input", (ev) => {
    const gain = Number((ev.target as HTMLInputElement).value) || 1;
    if ($("trackSetGainVal")) $("trackSetGainVal")!.textContent = `${Math.round(gain * 100)}%`;
  });
  $("btnLoadDemo")?.addEventListener("click", () => {
    const project = getActiveProject();
    pushUndoSnapshot();
    const demoLayer: StudioLayer = {
      id: defaultMakeId("lyr"),
      name: "เดโมพิณ (Demo Riff)",
      color: LAYER_COLORS[project.layers.length % LAYER_COLORS.length],
      instrument: project.instrument || "phin",
      volume: 0.9,
      muted: false,
      solo: false,
      channelMode: "stereo",
      waveMode: "wave",
      missingMedia: false,
      clips: [
        {
          id: defaultMakeId("clp"),
          name: "Lam Plearn Demo",
          startSec: Number(ui.playheadSec.toFixed(1)),
          duration: 8,
          trimStart: 0,
          gain: 1,
          stretchRate: 1,
          fadeIn: false,
          fadeOut: false,
          mediaId: null,
          peaks: makeWavePeaks(29, 48),
          synthNotes: [69, 72, 74, 76, 74, 72, 69, 67, 64, 67, 69],
        },
      ],
    };
    project.layers.push(demoLayer);
    ui.selectedLayerId = demoLayer.id;
    ui.selectedClipId = demoLayer.clips[0].id;
    persistState();
    studioCtrl.renderStudio();
    closePopovers();
    showToast(t("toastDemoLoaded", "โหลดเสียงเดโมลงไทม์ไลน์แล้ว"), { undoable: true });
  });

  // Relink a missing media file onto the layer that requested it.
  $<HTMLInputElement>("relinkAudioInput")?.addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    const layerId = ui.relinkLayerId;
    if (!file || !layerId) return;
    const project = getActiveProject();
    const layer = project.layers.find((l) => l.id === layerId);
    const clip = layer?.clips[0];
    if (!layer || !clip) return;
    pushUndoSnapshot();
    const mediaId = defaultMakeId("med");
    await storage.saveMediaBlob(mediaId, file, {
      name: file.name,
      mimeType: file.type,
      kind: "audio",
    });
    clip.mediaId = mediaId;
    layer.missingMedia = false;
    const decoded = await audioEngine.decodeMediaBlob(mediaId, file);
    if (decoded) {
      clip.peaks = decoded.peaks;
      clip.duration = Math.max(1.5, Number(decoded.duration.toFixed(2)));
    }
    ui.relinkLayerId = null;
    persistState();
    studioCtrl.renderStudio();
    showToast(t("toastRelinkOk", "เชื่อมไฟล์เสียงใหม่แล้ว"), { undoable: true });
  });

  // Real OfflineAudioContext DSP FX buttons (bakes synth-only clips into PCM first if needed)
  const ensureClipMediaForFx = async (layer: StudioLayer, clip: StudioLayer["clips"][number]): Promise<string | null> => {
    if (clip.mediaId) return clip.mediaId;
    if (!clip.synthNotes?.length) return null;
    const bakedId = defaultMakeId("med");
    const baked = await audioEngine.renderSynthClipToMedia(bakedId, clip.synthNotes, clip.duration, layer.instrument);
    if (!baked) return null;
    await storage.saveMediaBlob(bakedId, baked.blob, { name: clip.name, mimeType: "audio/wav", kind: "audio" });
    clip.mediaId = bakedId;
    clip.peaks = baked.peaks;
    return bakedId;
  };

  document.querySelectorAll<HTMLButtonElement>("[data-v11-fx]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fx = btn.dataset.v11Fx as AudacityEffect;
      const project = getActiveProject();
      const layer = project.layers.find((l) => l.id === ui.selectedLayerId);
      const clip = layer?.clips.find((c) => c.id === ui.selectedClipId);
      if (!layer || !clip) return;
      if (fx !== "silence") {
        const mediaId = await ensureClipMediaForFx(layer, clip);
        if (mediaId) {
          const res = await audioEngine.applyRealClipFx(mediaId, fx);
          if (res.ok && res.newMediaId && res.blob) {
            pushUndoSnapshot();
            await storage.saveMediaBlob(res.newMediaId, res.blob, { name: clip.name, kind: "audio" });
            clip.mediaId = res.newMediaId;
            if (res.peaks) clip.peaks = res.peaks;
            if (res.duration) clip.duration = Number(res.duration.toFixed(2));
            clip.fxTag = fx.toUpperCase();
            persistState();
            studioCtrl.renderStudio();
            showToast(`ประมวลผลเสียง ${fx} แล้ว`, { undoable: true });
            return;
          }
        }
      }
      studioCtrl.applyAudacityEffect(fx);
    });
  });

  // Timeline view & zoom controls
  document.querySelectorAll<HTMLButtonElement>("[data-wave-mode]").forEach((b) => {
    b.addEventListener("click", () => studioCtrl.setAllLayersWaveMode(b.dataset.waveMode as WaveMode));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tl-unit]").forEach((b) => {
    b.addEventListener("click", () => {
      ui.timelineUnit = b.dataset.tlUnit as TimelineUnit;
      studioCtrl.renderStudio();
    });
  });
  $("btnToggleGrid")?.addEventListener("click", () => {
    ui.dawGrid = !ui.dawGrid;
    studioCtrl.renderStudio();
  });
  $("btnStudioLoop")?.addEventListener("click", () => {
    ui.loop = !ui.loop;
    updateTransportButtons();
  });
  $("btnStudioClick")?.addEventListener("click", () => {
    ui.click = !ui.click;
    updateTransportButtons();
  });
  $("btnZoomOut")?.addEventListener("click", () => {
    ui.zoomPct = Math.max(50, ui.zoomPct - 20);
    studioCtrl.renderStudio();
  });
  $("btnZoomIn")?.addEventListener("click", () => {
    ui.zoomPct = Math.min(220, ui.zoomPct + 20);
    studioCtrl.renderStudio();
  });
  $("btnResetZoom")?.addEventListener("click", () => {
    ui.zoomPct = 100;
    studioCtrl.renderStudio();
  });
  $("btnHidePracticeVideo")?.addEventListener("click", () => {
    const project = getActiveProject();
    project.videoHidden = true;
    persistState();
    studioCtrl.renderPracticeVideoDock(project);
  });

  // Edit Layer / Swap Layer / Track Settings save buttons
  $("btnSaveEditLayer")?.addEventListener("click", () => {
    const project = getActiveProject();
    const layer = project.layers.find((l) => l.id === ui.selectedLayerId);
    if (!layer) return;
    pushUndoSnapshot();
    layer.name = $<HTMLInputElement>("editLayerNameInput")?.value.trim() || layer.name;
    layer.color = ui.editLayerColor;
    layer.channelMode = ($<HTMLSelectElement>("editLayerChannelSelect")?.value || "stereo") as ChannelMode;
    layer.waveMode = ($<HTMLSelectElement>("editLayerWaveSelect")?.value || "wave") as WaveMode;
    closeModal("editLayerModal");
    persistState();
    studioCtrl.renderStudio();
  });
  $("btnSaveTrackSettings")?.addEventListener("click", () => {
    const project = getActiveProject();
    const layer = project.layers.find((l) => l.id === ui.selectedLayerId);
    const clip = layer?.clips.find((c) => c.id === ui.selectedClipId);
    if (!layer || !clip) return;
    pushUndoSnapshot();
    clip.name = $<HTMLInputElement>("trackSetNameInput")?.value.trim() || clip.name;
    clip.tag = $<HTMLSelectElement>("trackSetTagSelect")?.value || "";
    clip.startSec = Math.max(0, Number($<HTMLInputElement>("trackSetStartInput")?.value) || 0);
    clip.duration = Math.max(0.5, Number($<HTMLInputElement>("trackSetDurInput")?.value) || 4);
    clip.gain = Number($<HTMLInputElement>("trackSetGainRange")?.value) || 1;
    clip.fadeIn = Boolean($<HTMLInputElement>("trackSetFadeInChk")?.checked);
    clip.fadeOut = Boolean($<HTMLInputElement>("trackSetFadeOutChk")?.checked);
    state.prefs.sameLayerPushSnap = Boolean($<HTMLInputElement>("trackCollPushChk")?.checked);
    const targetLayerId = $<HTMLSelectElement>("trackSetLayerSelect")?.value;
    if (targetLayerId && targetLayerId !== layer.id) {
      studioCtrl.moveClipToLayer(layer.id, clip.id, targetLayerId, clip.startSec, true);
    } else {
      studioCtrl.resolveLayerCollisions(layer, clip.id, state.prefs.sameLayerPushSnap);
    }
    closeModal("trackSettingsModal");
    persistState();
    studioCtrl.renderStudio();
  });
  $("btnConfirmSwapLayer")?.addEventListener("click", () => {
    const project = getActiveProject();
    const srcId = $<HTMLSelectElement>("swapSourceSelect")?.value;
    const tgtId = $<HTMLSelectElement>("swapTargetSelect")?.value;
    const clipId = $<HTMLSelectElement>("swapClipSelect")?.value;
    const action = $<HTMLSelectElement>("swapActionSelect")?.value || "move";
    if (srcId && tgtId && srcId !== tgtId) {
      if (action === "swap") {
        const srcIdx = project.layers.findIndex((l) => l.id === srcId);
        const tgtIdx = project.layers.findIndex((l) => l.id === tgtId);
        if (srcIdx >= 0 && tgtIdx >= 0) {
          pushUndoSnapshot();
          [project.layers[srcIdx], project.layers[tgtIdx]] = [project.layers[tgtIdx], project.layers[srcIdx]];
          persistState();
          studioCtrl.renderStudio();
          showToast(t("toastLayersSwapped", "สลับตำแหน่งเลเยอร์แล้ว"), { undoable: true });
        }
      } else if (clipId) {
        studioCtrl.moveClipToLayer(srcId, clipId, tgtId);
      }
    }
    closeModal("swapLayerModal");
  });

  // Score View interactions
  $("btnTabStyleStd")?.addEventListener("click", () => {
    scoreTabOnly = true;
    renderScoreView();
  });
  $("btnTabStyleFull")?.addEventListener("click", () => {
    scoreTabOnly = false;
    renderScoreView();
  });
  $("btnScoreModeEdit")?.addEventListener("click", () => {
    ui.scoreMode = "edit";
    renderScoreView();
  });
  $("btnScoreModePaper")?.addEventListener("click", () => {
    ui.scoreMode = "paper";
    renderScoreView();
  });
  $("btnPlayScore")?.addEventListener("click", () => {
    void playScorePlayback(true);
  });
  $("btnScoreAudioToggle")?.addEventListener("click", () => {
    void playScorePlayback(true);
  });
  $("btnStopScore")?.addEventListener("click", () => {
    stopScorePlaybackAll();
    const audioEl = $<HTMLAudioElement>("scoreRealAudioEl");
    const clips = getProjectAudioClips(getActiveProject());
    const active = clips.find((c) => c.mediaId === scoreAudioSourceChoice);
    if (audioEl && active) {
      audioEl.currentTime = active.trimStart;
      const seek = $<HTMLInputElement>("scoreAudioSeek");
      if (seek) seek.value = "0";
      const timeEl = $("scoreAudioTime");
      if (timeEl) timeEl.textContent = `00:00 / ${formatMmSs(active.duration)}`;
    }
  });
  $<HTMLSelectElement>("scoreAudioSourceSelect")?.addEventListener("change", (ev) => {
    stopScorePlaybackAll();
    scoreAudioSourceChoice = (ev.target as HTMLSelectElement).value;
    void syncScoreAudioBar(getActiveProject());
  });
  $<HTMLSelectElement>("scoreAudioSpeed")?.addEventListener("change", (ev) => {
    const audioEl = $<HTMLAudioElement>("scoreRealAudioEl");
    if (audioEl) audioEl.playbackRate = Math.max(0.5, Math.min(1.5, Number((ev.target as HTMLSelectElement).value) || 1));
  });
  $<HTMLInputElement>("scoreAudioSeek")?.addEventListener("input", (ev) => {
    const audioEl = $<HTMLAudioElement>("scoreRealAudioEl");
    const clips = getProjectAudioClips(getActiveProject());
    const active = clips.find((c) => c.mediaId === scoreAudioSourceChoice);
    if (!audioEl || !active) return;
    const frac = Math.max(0, Math.min(1, Number((ev.target as HTMLInputElement).value) / 1000));
    const clipEnd = Math.min(
      Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : active.trimStart + active.duration,
      active.trimStart + active.duration,
    );
    const totalDur = Math.max(0.2, clipEnd - active.trimStart);
    const relSec = frac * totalDur;
    audioEl.currentTime = active.trimStart + relSec;
    const timeEl = $("scoreAudioTime");
    if (timeEl) timeEl.textContent = `${formatMmSs(relSec)} / ${formatMmSs(totalDur)}`;
    const tabRoot = $("tabSheetContainer");
    if (tabRoot) setScorePlayhead(tabRoot, relSec * 1000);
  });
  $<HTMLAudioElement>("scoreRealAudioEl")?.addEventListener("ended", () => {
    stopScorePlaybackAll();
  });
  $("btnPrintA4")?.addEventListener("click", () => {
    const printArea = $("printArea");
    if (printArea) {
      renderPrint(printArea, buildExportDoc(getActiveProject()), { theme: "light", thaiNotes: true });
      window.setTimeout(() => window.print(), 120);
    }
  });
  $<HTMLSelectElement>("scoreKeySelect")?.addEventListener("change", (ev) => {
    getActiveProject().musicalKey = (ev.target as HTMLSelectElement).value as MusicalKeyId;
    persistState();
    renderScoreView();
  });
  $<HTMLSelectElement>("scoreDurationSelect")?.addEventListener("change", (ev) => {
    ui.scoreDuration = Number((ev.target as HTMLSelectElement).value) || 1;
  });
  $<HTMLSelectElement>("scoreViewFilter")?.addEventListener("change", (ev) => {
    ui.scoreViewFilter = (ev.target as HTMLSelectElement).value as UiState["scoreViewFilter"];
    renderScoreView();
  });
  $<HTMLSelectElement>("phinTuningSelect")?.addEventListener("change", (ev) => {
    ui.phinTuning = (ev.target as HTMLSelectElement).value as PhinTuningId;
    const project = getActiveProject();
    project.tuning = ui.phinTuning;
    // Force the cached sheet to be rebuilt for the new tuning.
    project.sheet = null;
    persistState();
    renderAll();
  });
  $<HTMLSelectElement>("scaleLockSelect")?.addEventListener("change", (ev) => {
    ui.scaleLock = (ev.target as HTMLSelectElement).value as ScaleLockId;
    renderScoreView();
  });
  $("btnAddRest")?.addEventListener("click", () => {
    const p = getActiveProject();
    pushUndoSnapshot();
    p.compositionItems.push({ id: scoreEditor.uid(), type: "rest", dur: ui.scoreDuration });
    p.sheet = null;
    persistState();
    renderScoreView();
  });
  $("btnDelLastNote")?.addEventListener("click", () => {
    const p = getActiveProject();
    if (!p.compositionItems.length) return;
    pushUndoSnapshot();
    p.compositionItems.pop();
    p.sheet = null;
    persistState();
    renderScoreView();
  });
  $("btnDemoPhin")?.addEventListener("click", () => {
    const p = getActiveProject();
    pushUndoSnapshot();
    p.compositionItems = scoreEditor.createPhinDemoItems();
    p.sheet = null;
    persistState();
    renderScoreView();
  });
  $("btnClearScore")?.addEventListener("click", () => {
    openConfirmModal("ล้างโน้ตทั้งหมด?", "ต้องการล้างโน้ตในโปรเจกต์นี้ใช่หรือไม่ (สามารถกดย้อนกลับได้)", () => {
      const p = getActiveProject();
      pushUndoSnapshot();
      p.compositionItems = [];
      p.sheet = null;
      selectedTabNoteIdx = null;
      persistState();
      renderScoreView();
    });
  });
  $("btnScoreZoomOut")?.addEventListener("click", () => {
    ui.scoreZoom = Math.max(80, ui.scoreZoom - 10);
    renderScoreView();
  });
  $("btnScoreZoomIn")?.addEventListener("click", () => {
    ui.scoreZoom = Math.min(140, ui.scoreZoom + 10);
    renderScoreView();
  });
  $("unifiedStaffSvg")?.addEventListener("click", (ev) => {
    const svg = $("unifiedStaffSvg") as SVGSVGElement | null;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const y = ((ev.clientY - rect.top) / rect.height) * 185;
    const midi = scoreEditor.staffYToMidi(y);
    const p = getActiveProject();
    audioEngine.playNote(midi, 0.45, p.instrument);
    pushUndoSnapshot();
    p.compositionItems.push({ id: scoreEditor.uid(), type: "note", midi, dur: ui.scoreDuration });
    p.sheet = null;
    persistState();
    renderScoreView();
  });
  $("tabSheetContainer")?.addEventListener("click", (ev) => {
    const g = (ev.target as Element).closest<SVGGElement>("g.n[data-i]");
    if (!g) return;
    selectedTabNoteIdx = Number(g.dataset.i);
    renderScoreView();
  });
  $("btnDockClose")?.addEventListener("click", () => {
    selectedTabNoteIdx = null;
    renderScoreView();
  });
  $<HTMLInputElement>("scoreTitleInput")?.addEventListener("input", (ev) => {
    getActiveProject().title = (ev.target as HTMLInputElement).value;
    persistState();
  });
  $<HTMLInputElement>("scoreComposerInput")?.addEventListener("input", (ev) => {
    getActiveProject().composer = (ev.target as HTMLInputElement).value;
    persistState();
  });
  $<HTMLTextAreaElement>("scoreLyricsInput")?.addEventListener("input", (ev) => {
    getActiveProject().lyrics = (ev.target as HTMLTextAreaElement).value;
    persistState();
  });

  // Piano + Thai Pads
  scoreEditor.buildPianoAndPad(
    (midi) => {
      const p = getActiveProject();
      audioEngine.playNote(midi, 0.45, p.instrument);
      pushUndoSnapshot();
      p.compositionItems.push({ id: scoreEditor.uid(), type: "note", midi, dur: ui.scoreDuration });
      p.sheet = null;
      persistState();
      renderScoreView();
    },
    (chord) => {
      const p = getActiveProject();
      audioEngine.playChord(chord, 0.7, p.instrument);
      pushUndoSnapshot();
      p.compositionItems.push({ id: scoreEditor.uid(), type: "chord", chord, dur: 1 });
      persistState();
      renderScoreView();
    },
  );

  // Publish & Cloud Actions
  $("btnExportNow")?.addEventListener("click", () => void executeExport());
  $("btnShareProject")?.addEventListener("click", async () => {
    if (!authState.signedIn) {
      openModal("authModal");
      showToast("กรุณาเข้าสู่ระบบ Google ก่อนแชร์ลิงก์โปรเจกต์", { variant: "warn" });
      return;
    }
    try {
      const project = getActiveProject();
      const saved = await backend.saveCloudProject(project);
      const { url } = await backend.createCloudShare(saved.id);
      await navigator.clipboard?.writeText(url).catch(() => {});
      showToast(`สร้างลิงก์แชร์แล้ว: ${url}`);
      void refreshCloudProjectsUi();
    } catch (err) {
      showToast((err as Error).message, { variant: "danger" });
    }
  });
  $("btnExportCorrection")?.addEventListener("click", async () => {
    const p = getActiveProject();
    if (!lastUploadedFile || !lastTranscriptionResult) {
      showToast("ส่งเฉลยได้หลังถอดโน้ตจากไฟล์เสียง", { variant: "warn" });
      return;
    }
    const bundleRes = await backend.exportTeamCorrection({
      clip: lastUploadedFile,
      jobId: p.lastJobId ?? null,
      audioSha: lastAudioSha,
      sourceFilename: p.title || lastUploadedFile.name,
      rawResult: lastTranscriptionResult,
      // Real edited events, not an empty array.
      editedEvents: (p.sheet?.notes ?? []).map((n) => ({
        start_ms: n.start_ms,
        end_ms: n.end_ms,
        midi_pitch: n.midi,
        confidence: 1,
        legato_marker: n.tag,
        legato_confidence: n.legatoConfidence ?? null,
        legato_source: n.legatoSource ?? null,
        string_hint: n.string ?? null,
      })),
      editOps: tabEditor.ops,
      meta: { instrument: p.instrument, lai: p.lai, tuning: p.tuning },
    });
    if (p.lastJobId && authState.signedIn) {
      // Send the FastAPI CorrectionIn-shaped body so the endpoint does not 422.
      await authorizedFetch(`/api/jobs/${p.lastJobId}/corrections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(bundleRes.serverPayload),
      }).catch(() => {});
    }
    download(bundleRes.blob, bundleRes.filename);
    showToast("ส่งออกชุดแก้ไขสำหรับทีมแล้ว");
  });

  // Auth & Settings
  $("authLogoutBtn")?.addEventListener("click", () => {
    authState = backend.signOutBackend();
    renderAuthUi();
    void refreshCloudProjectsUi();
    closeModal("authModal");
  });
  $("authGuestBtn")?.addEventListener("click", () => closeModal("authModal"));
  $("jobHistoryList")?.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-job-delete]");
    if (!btn) return;
    const id = Number(btn.dataset.jobDelete);
    if (!Number.isFinite(id)) return;
    openConfirmModal(
      t("jobDeleteConfirmTitle", "ลบงานถอดโน้ตนี้?"),
      t("jobDeleteConfirmBody", "ผลถอดโน้ตและไฟล์ที่เกี่ยวข้องบนเซิร์ฟเวอร์จะถูกลบถาวร"),
      () => {
        void deleteJob(id)
          .then(() => {
            showToast(t("jobDeleted", "ลบงานแล้ว"));
            void renderJobHistory();
          })
          .catch((err: Error) => showToast(err.message, { variant: "danger" }));
      },
    );
  });
  $("authDeleteAccountBtn")?.addEventListener("click", () => {
    openConfirmModal(
      t("deleteAccountConfirmTitle", "ลบบัญชีและข้อมูลทั้งหมด?"),
      t("deleteAccountConfirmBody", "บัญชี งานถอดโน้ต และข้อมูลบนเซิร์ฟเวอร์จะถูกลบถาวร กู้คืนไม่ได้"),
      () => {
        void deleteAccount()
          .then((res) => {
            authState = backend.signOutBackend();
            renderAuthUi();
            void refreshCloudProjectsUi();
            void renderJobHistory();
            closeModal("authModal");
            showToast(
              res.status === "pending"
                ? t("deleteAccountPending", "ส่งคำขอลบบัญชีแล้ว ระบบจะลบข้อมูลให้เสร็จเร็ว ๆ นี้")
                : t("deleteAccountDone", "ลบบัญชีและข้อมูลทั้งหมดแล้ว"),
            );
          })
          .catch((err: Error) => showToast(err.message, { variant: "danger" }));
      },
    );
  });
  $("confirmModalOk")?.addEventListener("click", () => {
    closeModal("confirmModal");
    ui.confirmCallback?.();
    ui.confirmCallback = null;
  });

  const bindPref = (id: string, key: keyof AppState["prefs"]) => {
    $<HTMLInputElement>(id)?.addEventListener("change", (ev) => {
      (state.prefs[key] as boolean) = (ev.target as HTMLInputElement).checked;
      applyPrefsToUi();
      persistState();
    });
  };
  bindPref("prefBeginnerChk", "beginnerMode");
  bindPref("prefMouseHudChk", "mouseHud");
  bindPref("prefSoundChk", "soundEnabled");
  bindPref("prefAutoSaveChk", "autoSave");
  bindPref("prefFretChk", "showFretboard");

  // Draggable mouse position HUD.
  const hud = $("mousePosHud");
  if (hud) {
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;
    hud.addEventListener("pointerdown", (ev) => {
      dragging = true;
      const rect = hud.getBoundingClientRect();
      offsetX = ev.clientX - rect.left;
      offsetY = ev.clientY - rect.top;
      hud.setPointerCapture?.(ev.pointerId);
      hud.classList.add("dragging");
    });
    hud.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const x = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - offsetX));
      const y = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - offsetY));
      hud.style.left = `${x}px`;
      hud.style.top = `${y}px`;
      hud.style.right = "auto";
      hud.style.bottom = "auto";
    });
    const endDrag = (): void => {
      if (!dragging) return;
      dragging = false;
      hud.classList.remove("dragging");
      state.prefs.mouseHudX = hud.offsetLeft;
      state.prefs.mouseHudY = hud.offsetTop;
      persistState();
    };
    hud.addEventListener("pointerup", endDrag);
    hud.addEventListener("pointercancel", endDrag);
  }

  // Retry queued uploads as soon as the browser reports it is online again.
  window.addEventListener("online", () => {
    if (!authState.signedIn) return;
    void backend
      .flushOfflineJobs()
      .then((res) => {
        if (res.sent > 0) showToast(t("offlineFlushed", "ส่งงานที่ค้างในคิวออฟไลน์แล้ว"));
        void renderJobHistory();
      })
      .catch(() => {});
  });

  // Clear the print snapshot after printing so the next Ctrl+P is never stale.
  window.addEventListener("afterprint", () => {
    $("printArea")?.replaceChildren();
  });

  // Open a cloud project snapshot in Studio.
  $("cloudProjectsGrid")?.addEventListener("click", async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-cloud-open]");
    if (!btn) return;
    const id = btn.dataset.cloudOpen;
    if (!id) return;
    try {
      const cloud = await backend.fetchCloudProject(id);
      const section = cloud.sections.find((s) => s.content && typeof s.content.studio === "object");
      const snapshot = section?.content?.studio as StudioProject | undefined;
      if (!snapshot) {
        showToast("โปรเจกต์นี้ไม่มีสแนปช็อต Studio", { variant: "warn" });
        return;
      }
      const loaded: StudioProject = {
        ...snapshot,
        id: snapshot.id || defaultMakeId("proj"),
        cloudProjectId: cloud.id,
        updatedAt: Date.now(),
      };
      const existing = state.projects.findIndex((p) => p.id === loaded.id);
      if (existing >= 0) state.projects[existing] = loaded;
      else state.projects.push(loaded);
      state.activeProjectId = loaded.id;
      selectedTabNoteIdx = null;
      persistState(true);
      renderAll();
      switchTab("studio");
      showToast("เปิดโปรเจกต์จากเซิร์ฟเวอร์แล้ว");
    } catch (err) {
      showToast((err as Error).message, { variant: "danger" });
    }
  });

  // Collapse/expand the Inspector dock.
  $("btnDockToggle")?.addEventListener("click", () => {
    const dock = $("dock");
    if (!dock) return;
    dock.classList.toggle("collapsed");
    $("btnDockToggle")?.setAttribute("aria-expanded", String(!dock.classList.contains("collapsed")));
  });

  $("btnExportDb")?.addEventListener("click", () => storage.exportSnapshotJson(state, "melodify-backup.json"));
  $("btnImportDb")?.addEventListener("click", () => $<HTMLInputElement>("importDbInput")?.click());
  $<HTMLInputElement>("importDbInput")?.addEventListener("change", async (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (!f) return;
    const imported = await storage.importSnapshotFile(f);
    if (imported?.projects?.length) {
      state = imported;
      persistState(true);
      renderAll();
      showToast("นำเข้าข้อมูลสำรองเรียบร้อย");
    }
  });
  $("btnResetSettings")?.addEventListener("click", () => {
    state.prefs = { ...storage.DEFAULT_PREFS };
    applyPrefsToUi();
    persistState(true);
  });
  $("btnResetStorage")?.addEventListener("click", () => {
    openConfirmModal("ล้างข้อมูลทั้งหมด?", "โปรเจกต์และไฟล์เสียงในเบราว์เซอร์จะถูกลบถาวร", async () => {
      storage.clearStateLocal();
      await storage.clearAllMediaBlobs();
      state.projects = createStarterProjects();
      state.activeProjectId = state.projects[0].id;
      persistState(true);
      renderAll();
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-undo-action").forEach((b) => b.addEventListener("click", performUndo));
  document.querySelectorAll<HTMLButtonElement>(".btn-redo-action").forEach((b) => b.addEventListener("click", performRedo));

  // Global Keyboard Shortcuts
  window.addEventListener("keydown", (ev) => {
    const tag = (ev.target as HTMLElement)?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (ev.key === "Escape") {
      if (ev.shiftKey) {
        stopStudio();
        audioEngine.stopAllAudio();
      } else {
        closeAllModals();
        cassetteCtrl.skipActiveCassetteCountdown();
      }
      return;
    }
    if (typing) return;
    if (ev.code === "KeyI" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault();
      $("btnDockToggle")?.click();
      return;
    }
    // Score view: piano keys (no modifier) and chord-pad keys (Shift).
    if (state.activeTab === "score" && ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      const key = ev.key.toUpperCase();
      const sel = ev.shiftKey ? "#melodyPadChords [data-key]" : "#pianoKeysWrap [data-key]";
      const btn = [...document.querySelectorAll<HTMLButtonElement>(sel)].find(
        (b) => b.dataset.key === key,
      );
      if (btn) {
        ev.preventDefault();
        btn.click();
        return;
      }
    }
    // Use physical ev.code so Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z / S / Delete work on BOTH Thai and English keyboards!
    if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyZ") {
      ev.preventDefault();
      if (ev.shiftKey) performRedo();
      else performUndo();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyY") {
      ev.preventDefault();
      performRedo();
    } else if ((ev.key === "Delete" || ev.key === "Backspace") && state.activeTab === "studio" && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      studioCtrl.deleteSelectedClipOrLayer(ev.shiftKey);
    } else if (ev.code === "Space") {
      ev.preventDefault();
      if (state.activeTab === "studio") $("btnStudioPlay")?.click();
      else if (state.activeTab === "score") {
        // Space toggles Play/Stop in the Score view instead of restarting.
        if (scorePlaying) $("btnStopScore")?.click();
        else $("btnPlayScore")?.click();
      }
    } else if (ev.code === "KeyS" && state.activeTab === "studio" && !ev.ctrlKey && !ev.metaKey) {
      studioCtrl.splitActiveClip();
    } else if (ev.key === "?") {
      openModal("shortcutsModal");
    }
  });

  window.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    if (!target.closest("#langMenuWrap")) $("langDropdown")?.classList.add("hidden");
    if (!target.closest("#moreToolsPopover") && !target.closest("#btnMoreStudioTools")) {
      closePopovers();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Boot                                                               */
/* ------------------------------------------------------------------ */

async function init(): Promise<void> {
  if (isShareMode) return;

  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  const saved = storage.loadStateLocal();
  if (saved?.projects?.length) {
    state = {
      ...state,
      ...saved,
      prefs: { ...storage.DEFAULT_PREFS, ...(saved.prefs ?? {}) },
      eq: { ...state.eq, ...(saved.eq ?? {}) },
    };
  } else {
    state.projects = createStarterProjects();
    state.activeProjectId = state.projects[0].id;
  }

  const proj = getActiveProject();
  ui.selectedLayerId = proj.layers[0]?.id ?? null;
  ui.selectedClipId = proj.layers[0]?.clips[0]?.id ?? null;

  applyPrefsToUi();
  bindEvents();
  renderAll();

  await initI18n(state.prefs.lang);
  applyI18nDom();
  // Reflect the active language in the picker (cold boot or restored pref).
  const activeLang = getLang();
  if ($("langBtnShort")) $("langBtnShort")!.textContent = LANG_LABELS[activeLang]?.short ?? activeLang.toUpperCase();
  document.querySelectorAll<HTMLButtonElement>(".lang-option").forEach((opt) => {
    const active = opt.dataset.lang === activeLang;
    opt.classList.toggle("active", active);
    opt.setAttribute("aria-checked", String(active));
  });
  renderAll();
  await rehydrateIndexedDbMedia();
  renderAll();

  void backend.initBackend((nextAuth) => {
    authState = nextAuth;
    renderAuthUi();
    void refreshCloudProjectsUi();
    void renderJobHistory();
    if (nextAuth.signedIn) void backend.flushOfflineJobs();
  });
}

void init();
