/**
 * Melody Studio v1.3 — External Store (useSyncExternalStore)
 * Shared state contract for OpenCode (Home/Score/Publish) and Freebuff CLI (Audio/Studio/Account).
 */
import { translate, DEFAULT_LANG, SUPPORTED_LANGS } from '@/lib/v13/dictionaries';
import { makeId } from '@/lib/id';
import { createContext, useContext, useSyncExternalStore } from 'react';

import { V13_LAYER_COLORS, V13_MAX_PLAYBACK_RATE, V13_MIN_PLAYBACK_RATE } from '@/theme/v13-tokens';
import type {
  CompositionItem,
  StudioClip,
  StudioLayer,
  StudioProject,
  TransportState,
  V13Prefs,
  V13StoreState,
  V13UiState,
  WorkspaceTab,
} from '@/types/v13';

const MAX_UNDO = 40;

export function clampPlaybackRate(rate: number): number {
  const n = Number(rate);
  if (!Number.isFinite(n)) return 1;
  return Math.min(V13_MAX_PLAYBACK_RATE, Math.max(V13_MIN_PLAYBACK_RATE, n));
}

export function clampMasterVolume(vol: number): number {
  const n = Number(vol);
  if (!Number.isFinite(n)) return 0.82;
  return Math.min(1, Math.max(0, n));
}

export function createStarterProject(title?: string, lang = state.prefs.lang): StudioProject {
  const now = Date.now();
  const layerId = makeId('layer');
  return {
    id: makeId('proj'),
    title: title ?? translate(lang, 'starterTitle'),
    composer: '',
    lyrics: '',
    bpm: 112,
    musicalKey: 'phin_pentatonic',
    instrument: 'phin',
    lai: 'yai',
    tuning: 'yai',
    strings: 3,
    refVideo: null,
    videoHidden: false,
    updatedAt: now,
    layers: [
      {
        id: layerId,
        name: translate(lang, 'leadPhin'),
        color: V13_LAYER_COLORS[0],
        instrument: 'phin',
        volume: 1,
        muted: false,
        solo: false,
        channelMode: 'stereo',
        waveMode: 'wave',
        missingMedia: false,
        clips: [],
      },
    ],
    compositionItems: [
      { id: makeId('n'), type: 'note', midi: 64, dur: 0.5, stringIdx: 0, fret: 0, startMs: 0, endMs: 268 },
      { id: makeId('n'), type: 'note', midi: 67, dur: 0.5, stringIdx: 0, fret: 3, startMs: 268, endMs: 536 },
      { id: makeId('n'), type: 'note', midi: 69, dur: 0.5, stringIdx: 0, fret: 5, tag: 'h', startMs: 536, endMs: 804 },
      { id: makeId('n'), type: 'note', midi: 71, dur: 0.5, stringIdx: 0, fret: 7, startMs: 804, endMs: 1071 },
      { id: makeId('n'), type: 'note', midi: 72, dur: 1, stringIdx: 0, fret: 8, startMs: 1071, endMs: 1607 },
      { id: makeId('n'), type: 'note', midi: 69, dur: 1, stringIdx: 0, fret: 5, startMs: 1607, endMs: 2143 },
    ],
    cloudProjectId: null,
    lastJobId: null,
    sourceAudioUri: null,
    separatedAudioUri: null,
  };
}

const initialProject = createStarterProject(undefined, DEFAULT_LANG);

/** The demo song the app makes by itself, never edited: a placeholder, not the user's work. */
export function isUntouchedStarter(project: StudioProject): boolean {
  if (!SUPPORTED_LANGS.some((lang) => project.title === translate(lang, 'starterTitle') || project.title === translate(lang, 'btnDemoPhin'))) return false;
  // Ids differ by device, the layer's name by language, and a save drops empty fields.
  const content = (value: unknown): unknown => (Array.isArray(value) ? value.map(content)
    : value && typeof value === 'object' ? Object.entries(value)
      .filter(([key, part]) => part !== null && part !== undefined && !['id', 'title', 'name', 'updatedAt'].includes(key))
      .sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, part]) => [key, content(part)]) : value);
  return JSON.stringify(content(project)) === JSON.stringify(content(initialProject));
}

function initialV13State(project: StudioProject): V13StoreState {
  return {
    projects: [project],
    activeProjectId: project.id,
    prefs: {
      lang: 'th',
      beginnerMode: true,
      soundEnabled: true,
      autoSave: true,
      showFretboard: true,
      sameLayerPushSnap: true,
    },
    transport: {
      playing: false,
      currentTimeSec: 0,
      speed: 1,
      offsetMs: 0,
      loopOn: false,
      loopA: 0,
      loopB: 8,
      masterVol: 0.82,
      audioSource: 'original',
    },
    ui: {
      activeTab: 'home',
      selectedLayerId: project.layers[0]?.id ?? null,
      selectedClipId: null,
      selectedItemId: null,
      timelineUnit: 'bars',
      clipEdgeMode: 'trim',
      zoomPct: 100,
      scoreMode: 'edit',
      scoreViewFilter: 'all',
      tabDisplayMode: 'tab_only',
      pdfPrintMode: 'tab_only',
      phinTuning: 'Am',
      scoreInput: 'neck',
      metronome: false,
    },
    undoStack: [],
    redoStack: [],
  };
}

let state: V13StoreState = initialV13State(initialProject);

export function hasInitialV13Projects(): boolean {
  return state.projects.length === 1 && state.projects[0] === initialProject;
}

/**
 * Back to a fresh workspace (one starter project, default prefs but the same language, empty history). Used when the user
 * wipes local data or deletes the account, so no v1.3 project outlives the wipe in memory.
 */
export function resetV13Store(): void {
  const { lang } = state.prefs;
  state = initialV13State(createStarterProject());
  state.prefs.lang = lang;
  emit();
}

const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function getV13State(): V13StoreState {
  return state;
}

export function subscribeV13(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * One screen's subscription. While the screen is hidden its components are not woken; when it is shown
 * again each compares its value once, so only what really changed re-renders.
 */
export function createV13ScreenGate() {
  const own = new Set<() => void>();
  let active = true;
  let unsubscribe: (() => void) | null = null;
  const notify = () => { if (active) for (const fn of own) fn(); };
  return {
    subscribe(listener: () => void) {
      own.add(listener);
      unsubscribe ??= subscribeV13(notify);
      return () => {
        own.delete(listener);
        if (own.size) return;
        unsubscribe?.();
        unsubscribe = null;
      };
    },
    setActive(next: boolean) {
      if (next === active) return;
      active = next;
      notify();
    },
  };
}

export const V13ScreenGate = createContext<{ subscribe: typeof subscribeV13 }>({ subscribe: subscribeV13 });

export function useV13Store<T>(selector: (s: V13StoreState) => T): T {
  return useSyncExternalStore(
    useContext(V13ScreenGate).subscribe,
    () => selector(state),
    () => selector(state),
  );
}

/** Also updates while its screen is hidden: for playback, which keeps sounding on other tabs. */
export function useV13StoreLive<T>(selector: (s: V13StoreState) => T): T {
  return useSyncExternalStore(
    subscribeV13,
    () => selector(state),
    () => selector(state),
  );
}

export function getActiveV13Project(s: V13StoreState = state): StudioProject | null {
  if (!s.activeProjectId) return s.projects[0] ?? null;
  return s.projects.find((p) => p.id === s.activeProjectId) ?? s.projects[0] ?? null;
}

/**
 * Replace the active project, with automatic Undo history. The updater must return new objects for what it
 * changes and never write to its argument: undo keeps the old project itself, and unchanged parts keep
 * their identity so they do not re-render. Returning the argument itself means nothing changed: no undo step.
 */
export function updateActiveV13Project(
  updater: (proj: StudioProject) => StudioProject,
  opts: { recordUndo?: boolean; transcription?: boolean } = { recordUndo: true },
): void {
  const current = getActiveV13Project();
  if (!current) return;
  const changed = updater(current);
  if (changed === current) return;
  const nextProj = { ...changed, updatedAt: Date.now() };
  if (nextProj.compositionItems !== current.compositionItems || nextProj.instrument !== current.instrument
    || nextProj.tuning !== current.tuning || nextProj.capo !== current.capo || nextProj.bpm !== current.bpm) {
    nextProj.scoreRevision = (current.scoreRevision ?? 0) + 1;
    nextProj.scoreEdited = !opts.transcription;
  }
  // Carry unrecorded typing through existing history without adding a step per keystroke.
  const patch: Partial<StudioProject> = {};
  if (opts.recordUndo === false) {
    for (const key of ['title', 'composer', 'lyrics'] as const) {
      if (nextProj[key] !== current[key]) patch[key] = nextProj[key];
    }
    if (nextProj.videoHidden !== current.videoHidden) patch.videoHidden = nextProj.videoHidden;
  }
  const preserve = (stack: StudioProject[]) => Object.keys(patch).length
    ? stack.map((entry) => ({ ...entry, ...patch }))
    : stack;
  const undoStack = opts.recordUndo !== false
    ? [...state.undoStack.slice(-(MAX_UNDO - 1)), current]
    : preserve(state.undoStack);
  state = {
    ...state,
    projects: state.projects.map((p) => (p.id === current.id ? nextProj : p)),
    undoStack,
    redoStack: opts.recordUndo !== false ? [] : preserve(state.redoStack),
  };
  emit();
}

/** Another song starts from its own beginning: the playhead and loop of the last one mean nothing in it. */
function transportFor(projectId: string | null): TransportState {
  return projectId === state.activeProjectId ? state.transport
    : { ...state.transport, playing: false, currentTimeSec: 0, loopOn: false, loopA: 0, loopB: 8 };
}

export function setV13Projects(projects: StudioProject[], activeProjectId?: string | null): void {
  const nextActive = activeProjectId ?? state.activeProjectId ?? projects[0]?.id ?? null;
  state = { ...state, projects, activeProjectId: nextActive, transport: transportFor(nextActive) };
  emit();
}

export function createV13ConflictCopy(project: StudioProject, suffix: string): StudioProject {
  return { ...project, id: makeId('proj'), title: `${project.title} (${suffix})`, updatedAt: Date.now() };
}

export function selectV13Project(projectId: string): void {
  const found = state.projects.find((p) => p.id === projectId);
  if (!found) return;
  state = {
    ...state,
    activeProjectId: found.id,
    transport: transportFor(found.id),
    ui: {
      ...state.ui,
      selectedLayerId: found.layers[0]?.id ?? null,
      selectedClipId: found.layers[0]?.clips[0]?.id ?? null,
      selectedItemId: null,
    },
    undoStack: [],
    redoStack: [],
  };
  emit();
}

export function createV13Project(partial?: Partial<StudioProject>): StudioProject {
  const base = createStarterProject(partial?.title);
  const inst = partial?.instrument ?? base.instrument;
  const defaultLayers = partial?.layers ?? base.layers.map((l, idx) => (
    idx === 0 && inst === 'guitar'
      ? { ...l, name: translate(state.prefs.lang, 'leadGuitar'), instrument: 'guitar' as const }
      : { ...l, instrument: inst }
  ));
  const proj: StudioProject = { ...base, ...partial, layers: defaultLayers };
  state = {
    ...state,
    projects: [proj, ...state.projects],
    activeProjectId: proj.id,
    transport: transportFor(proj.id),
    ui: {
      ...state.ui,
      selectedLayerId: proj.layers[0]?.id ?? null,
      selectedClipId: proj.layers[0]?.clips[0]?.id ?? null,
      selectedItemId: null,
    },
    undoStack: [],
    redoStack: [],
  };
  emit();
  return proj;
}

export function deleteV13Project(projectId: string): void {
  const remaining = state.projects.filter((p) => p.id !== projectId);
  const nextProjects = remaining.length > 0 ? remaining : [createStarterProject()];
  const nextActive = state.activeProjectId === projectId ? nextProjects[0].id : state.activeProjectId;
  const activeProj = nextProjects.find((p) => p.id === nextActive) ?? nextProjects[0];
  state = {
    ...state,
    projects: nextProjects,
    activeProjectId: nextActive,
    transport: transportFor(nextActive),
    ui: {
      ...state.ui,
      selectedLayerId: activeProj?.layers[0]?.id ?? null,
      selectedClipId: activeProj?.layers[0]?.clips[0]?.id ?? null,
      selectedItemId: null,
    },
    undoStack: [],
    redoStack: [],
  };
  emit();
}

export function addV13Layer(layer?: Partial<StudioLayer>): StudioLayer | null {
  const current = getActiveV13Project();
  if (!current) return null;
  const created: StudioLayer = {
    id: makeId('layer'),
    name: layer?.name ?? translate(state.prefs.lang, 'trackNumber').replace('{n}', String(current.layers.length + 1)),
    color: layer?.color ?? V13_LAYER_COLORS[current.layers.length % V13_LAYER_COLORS.length],
    instrument: layer?.instrument ?? current.instrument,
    volume: 1,
    muted: false,
    solo: false,
    channelMode: 'stereo',
    waveMode: 'wave',
    missingMedia: false,
    clips: [],
    ...layer,
  };
  updateActiveV13Project((p) => ({ ...p, layers: [...p.layers, created] }));
  patchV13Ui({ selectedLayerId: created.id });
  return created;
}

/** Remove a layer by ID (used by delete button and rollback on failed transcription). */
export function removeV13Layer(layerId: string, opts: { recordUndo?: boolean } = { recordUndo: true }): void {
  updateActiveV13Project(
    (p) => ({ ...p, layers: p.layers.filter((l) => l.id !== layerId) }),
    opts,
  );
  const active = getActiveV13Project();
  if (state.ui.selectedLayerId === layerId) {
    patchV13Ui({ selectedLayerId: active?.layers[0]?.id ?? null, selectedClipId: null });
  }
}

export function addV13Clip(layerId: string, clip: Omit<StudioClip, 'id'> & { id?: string }): StudioClip {
  const created: StudioClip = { ...clip, id: clip.id ?? makeId('clip') };
  updateActiveV13Project((p) => ({
    ...p,
    layers: p.layers.map((l) => (l.id === layerId ? { ...l, clips: [...l.clips, created] } : l)),
  }));
  patchV13Ui({ selectedLayerId: layerId, selectedClipId: created.id });
  return created;
}

export function setV13CompositionItems(items: CompositionItem[]): void {
  updateActiveV13Project((p) => ({ ...p, compositionItems: items }));
}

export function undoV13(): boolean {
  if (state.undoStack.length === 0) return false;
  const current = getActiveV13Project();
  if (!current) return false;
  const previous = state.undoStack[state.undoStack.length - 1];
  state = {
    ...state,
    projects: state.projects.map((p) => (p.id === current.id ? { ...previous, updatedAt: Date.now(), scoreRevision: (current.scoreRevision ?? 0) + 1 } : p)),
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack.slice(-(MAX_UNDO - 1)), current],
  };
  emit();
  return true;
}

export function redoV13(): boolean {
  if (state.redoStack.length === 0) return false;
  const current = getActiveV13Project();
  if (!current) return false;
  const next = state.redoStack[state.redoStack.length - 1];
  state = {
    ...state,
    projects: state.projects.map((p) => (p.id === current.id ? { ...next, updatedAt: Date.now(), scoreRevision: (current.scoreRevision ?? 0) + 1 } : p)),
    redoStack: state.redoStack.slice(0, -1),
    undoStack: [...state.undoStack.slice(-(MAX_UNDO - 1)), current],
  };
  emit();
  return true;
}

export function patchV13Transport(patch: Partial<TransportState>): void {
  const next: TransportState = { ...state.transport, ...patch };
  if (patch.speed !== undefined) next.speed = clampPlaybackRate(patch.speed);
  if (patch.masterVol !== undefined) next.masterVol = clampMasterVolume(patch.masterVol);
  if ((Object.keys(next) as (keyof TransportState)[]).every((key) => next[key] === state.transport[key])) return;
  state = { ...state, transport: next };
  emit();
}

export function patchV13Ui(patch: Partial<V13UiState>): void {
  state = { ...state, ui: { ...state.ui, ...patch } };
  emit();
}

export function setV13ActiveTab(tab: WorkspaceTab): void {
  patchV13Ui({ activeTab: tab });
}

export function patchV13Prefs(patch: Partial<V13Prefs>): void {
  state = { ...state, prefs: { ...state.prefs, ...patch } };
  emit();
}
