import type { Sheet } from "../notemapper/mapper";

export type WorkspaceTab = "home" | "studio" | "score" | "publish";
export type StudioInstrument = "phin" | "piano" | "khaen" | "ranat" | "guitar";
export type MusicalKeyId =
  | "phin_pentatonic"
  | "C_major"
  | "D_major"
  | "E_major"
  | "F_major"
  | "G_major"
  | "A_major"
  | "A_minor"
  | "D_minor";

export type PhinTuningId = "Am" | "Gm" | "Em";
export type ScaleLockId = "free" | "am_phin" | "gm_phin" | "c_major";
export type ChannelMode = "stereo" | "mono" | "left" | "right";
export type WaveMode = "wave" | "infrared" | "split";
export type TimelineUnit = "bars" | "sec" | "min";
export type ClipEdgeMode = "trim" | "stretch";
export type ScoreMode = "edit" | "paper";
export type ScoreViewFilter = "all" | "staff" | "tab" | "thai";

export type CompositionItem =
  | {
      id: string;
      type: "note";
      midi: number;
      dur: number;
      stringIdx?: number;
      fret?: number;
      tag?: "h" | "p" | "~" | "s" | null;
      /** Accent (>) on this pluck. */
      accent?: boolean;
      startMs?: number;
      endMs?: number;
    }
  | {
      id: string;
      type: "rest";
      dur: number;
      startMs?: number;
      endMs?: number;
    }
  | {
      id: string;
      type: "chord";
      chord: string;
      dur: number;
    };

export interface StudioClip {
  id: string;
  name: string;
  tag?: string;
  startSec: number;
  duration: number;
  trimStart: number;
  gain: number;
  stretchRate: number;
  fadeIn: boolean;
  fadeOut: boolean;
  silenced?: boolean;
  reversed?: boolean;
  fxTag?: string;
  mediaId: string | null;
  peaks: number[];
  synthNotes: number[] | null;
}

export interface StudioLayer {
  id: string;
  name: string;
  color: string;
  instrument: StudioInstrument;
  volume: number;
  muted: boolean;
  solo: boolean;
  channelMode: ChannelMode;
  waveMode: WaveMode;
  missingMedia: boolean;
  clips: StudioClip[];
}

export type RefVideo =
  | {
      type: "local";
      mediaId: string;
      title: string;
      objectUrl?: string;
    }
  | {
      type: "link";
      platform: string;
      title: string;
      url: string;
      embedUrl?: string;
      startSec: number;
      endSec: number;
    };

export interface StudioProject {
  id: string;
  title: string;
  composer: string;
  lyrics: string;
  bpm: number;
  musicalKey: MusicalKeyId;
  instrument: StudioInstrument;
  lai?: string;
  tuning?: string;
  strings?: number;
  refVideo: RefVideo | null;
  /** Practice video dock manually hidden by the user. */
  videoHidden?: boolean;
  updatedAt: number;
  layers: StudioLayer[];
  compositionItems: CompositionItem[];
  /** Optional authoritative Melodify transcription sheet kept in sync via score-bridge. */
  sheet?: Sheet | null;
  cloudProjectId?: string | null;
  lastJobId?: number | null;
}

export interface AppPrefs {
  lang: string;
  beginnerMode: boolean;
  mouseHud: boolean;
  soundEnabled: boolean;
  autoSave: boolean;
  showFretboard: boolean;
  sameLayerPushSnap: boolean;
  /** Last dragged position of the mouse HUD, in viewport pixels. */
  mouseHudX?: number;
  mouseHudY?: number;
}

export interface EqSettings {
  low: number;
  mid: number;
  high: number;
  pitch: number;
}

export interface AppState {
  activeTab: WorkspaceTab;
  activeProjectId: string | null;
  projects: StudioProject[];
  prefs: AppPrefs;
  eq: EqSettings;
  masterVol: number;
}

export interface UiState {
  selectedLayerId: string | null;
  selectedClipId: string | null;
  playheadSec: number;
  isPlayingStudio: boolean;
  scrubSpeed: number;
  isRecording: boolean;
  loop: boolean;
  click: boolean;
  dawGrid: boolean;
  timelineUnit: TimelineUnit;
  clipEdgeMode: ClipEdgeMode;
  zoomPct: number;
  showEq: boolean;
  scoreMode: ScoreMode;
  scoreViewFilter: ScoreViewFilter;
  scoreDuration: number;
  scoreZoom: number;
  phinTuning: PhinTuningId;
  scaleLock: ScaleLockId;
  uploadTab: "audio" | "video" | "link";
  pendingUpload: {
    kind: "audio" | "video" | "link";
    name: string;
    mimeType?: string;
    blob?: Blob;
    objectUrl?: string;
    platform?: string;
    url?: string;
    embedUrl?: string;
  } | null;
  confirmCallback: (() => void) | null;
  tapTimes: number[];
  relinkLayerId: string | null;
  editLayerColor: string;
  dragTrackIdx: number | null;
  lastSyncedExportProjectId: string | null;
  lastFocusedElement: HTMLElement | null;
  practiceSpeed: number;
  practiceLoop: boolean;
  loopStartSec: number;
  loopEndSec: number;
  latencyOffsetMs: number;
}
