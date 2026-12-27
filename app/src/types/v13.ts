/**
 * Melody Studio v1.3 — Cross-Platform Data Models (React Native + Expo Web)
 * Ported from web/src/v13/types.ts without DOM dependencies.
 */
import type { Note } from '@/lib/music';
import type { FingeringPreference } from '@/lib/v13/fingering';

export type WorkspaceTab = 'home' | 'studio' | 'score' | 'publish';
export type StudioInstrument = 'phin' | 'piano' | 'khaen' | 'ranat' | 'guitar';
/** Instruments accepted by backend /api/queue/jobs and /api/youtube/import. */
export type BackendInstrument = 'phin' | 'guitar';

export type MusicalKeyId =
  | 'phin_pentatonic'
  | 'C_major'
  | 'D_major'
  | 'E_major'
  | 'F_major'
  | 'G_major'
  | 'A_major'
  | 'A_minor'
  | 'D_minor';

export type PhinTuningId = 'Am' | 'Gm' | 'Em';
export type BackendTuningKey = '' | 'yai' | 'noi' | 'standard';
export type ScaleLockId = 'free' | 'am_phin' | 'gm_phin' | 'c_major';
export type ChannelMode = 'stereo' | 'mono' | 'left' | 'right';
export type WaveMode = 'wave' | 'infrared' | 'split';
export type TimelineUnit = 'bars' | 'sec' | 'min';
export type ClipEdgeMode = 'trim' | 'stretch';
export type ScoreMode = 'edit' | 'practice' | 'paper';
export type ScoreViewFilter = 'all' | 'staff' | 'tab' | 'thai';
/** Guitar Pro default = tab_only; 1-click toggle to tab_thai. */
export type TabDisplayMode = 'tab_only' | 'tab_thai';
/** 3 printable/exportable PDF A4 modes. */
export type PdfPrintMode = 'tab_only' | 'tab_thai' | 'thai_8room';
export type AudioSourceMode = 'original' | 'separated' | 'synth';

export type CompositionItem =
  | {
      id: string;
      type: 'note';
      midi: number;
      dur: number;
      stringIdx?: number;
      fret?: number;
      /**
       * The user set this note's string/fret in the Inspector: Smart Fingering keeps it and fingers
       * the rest of the phrase around it.
       */
      fingerLocked?: boolean;
      userEdited?: boolean;
      part?: number | null;
      voiceRole?: 'pair' | null;
      legatoGroupId?: number | null;
      legatoCluster?: boolean | null;
      tag?: 'h' | 'p' | '~' | null;
      slide?: boolean;
      accent?: boolean;
      tuplet?: number | null;
      tremolo?: boolean;
      /** AI was unsure of this; cleared when the user confirms or edits */
      unsure?: 'pitch' | 'technique' | 'tremolo';
      startMs?: number;
      endMs?: number;
    }
  | {
      id: string;
      type: 'rest';
      dur: number;
      startMs?: number;
      endMs?: number;
    }
  | {
      id: string;
      type: 'chord';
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
  /** Fade lengths; unset means the short default (see fadeSeconds). */
  fadeInSec?: number;
  fadeOutSec?: number;
  silenced?: boolean;
  reversed?: boolean;
  fxTag?: string;
  mediaId: string | null;
  /** Local file URI (native expo-file-system) or object URL (web). */
  uri?: string | null;
  peaks: number[];
  synthNotes: number[] | null;
  /** Right-click colours; unset follows the layer colour. */
  labelColor?: string;
  waveColor?: string;
}

/** A file in the Studio's Files panel (like Audition's): imported once, dragged onto tracks as clips. */
export interface StudioMedia {
  id: string;
  name: string;
  uri?: string | null;
  duration: number;
  peaks: number[];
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
      type: 'local';
      mediaId: string;
      title: string;
      uri?: string;
      /** where transport time 0 sits inside the file, seconds (a clip cut from a longer video) */
      startSec?: number;
    }
  | {
      type: 'link';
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
  videoHidden?: boolean;
  updatedAt: number;
  scoreRevision?: number;
  scoreEdited?: boolean;
  capo?: number;
  /** Practice: note ids where a phrase starts, once the user has moved the automatic cuts. */
  phraseCuts?: string[];
  /** Unset = flat. */
  eq?: EqSettings;
  layers: StudioLayer[];
  /** Files panel: imported files not (or not only) on a track yet. */
  media?: StudioMedia[];
  compositionItems: CompositionItem[];
  /** Synced RN Note[] representation for legacy/shared components & cloud snapshots. */
  notes?: Note[];
  cloudProjectId?: string | null;
  lastJobId?: number | null;
  /** Original raw audio URI for Score real-audio playback bar. */
  sourceAudioUri?: string | null;
  /** Demucs separated lead stem URI if available. */
  separatedAudioUri?: string | null;
}

export interface V13Prefs {
  /** Hand-position preference for Smart Fingering (Auto / Open 0-4 / Mid 5-8 / High 9-12). */
  fingeringPref?: FingeringPreference;
  lang: 'th' | 'en' | 'zh' | 'yue' | 'nan' | 'ja';
  beginnerMode: boolean;
  soundEnabled: boolean;
  autoSave: boolean;
  showFretboard: boolean;
  sameLayerPushSnap: boolean;
  /** Home "getting started" card was dismissed. */
  coachDismissed?: boolean;
  /** Practice: share of the score area given to the reference video (0..1); kept across reloads. */
  practiceSplit?: number;
  /** Studio: the same share for its reference video. */
  studioSplit?: number;
}

/** Studio 3-band EQ, dB in [-12, 12]. */
export interface EqSettings {
  low: number;
  mid: number;
  high: number;
}

export interface TransportState {
  playing: boolean;
  currentTimeSec: number;
  /** Clamped to [0.5, 1.25]. */
  speed: number;
  /** Sync offset in ms for real audio vs TAB playhead (handles intro silence). */
  offsetMs: number;
  loopOn: boolean;
  loopA: number;
  loopB: number;
  /** Master volume [0, 1] — 0 is valid mute! */
  masterVol: number;
  audioSource: AudioSourceMode;
}

export interface V13UiState {
  activeTab: WorkspaceTab;
  selectedLayerId: string | null;
  selectedClipId: string | null;
  selectedItemId: string | null;
  timelineUnit: TimelineUnit;
  clipEdgeMode: ClipEdgeMode;
  zoomPct: number;
  gridHidden?: boolean;
  scoreMode: ScoreMode;
  scoreViewFilter: ScoreViewFilter;
  tabDisplayMode: TabDisplayMode;
  pdfPrintMode: PdfPrintMode;
  phinTuning: PhinTuningId;
  scaleLock?: ScaleLockId;
  /** Score input tool shown in edit mode. */
  scoreInput?: 'neck' | 'piano' | 'pad';
  /** Practice metronome: one-bar count-in, then a click on every beat. */
  metronome?: boolean;
}

export interface V13StoreState {
  projects: StudioProject[];
  activeProjectId: string | null;
  prefs: V13Prefs;
  transport: TransportState;
  ui: V13UiState;
  undoStack: StudioProject[];
  redoStack: StudioProject[];
}
