/**
 * App state: projects, sections, practice settings and the in-progress "new transcription" draft.
 * A tiny external store (no extra dependency). Read with useStore(selector); write with the
 * actions below. Data is mock until the API client is wired (see docs/UX-REQUIREMENTS.md).
 */
import { currentText } from '@/lib/v13/i18n';
import { useSyncExternalStore } from 'react';

import { showAlert, showConfirm } from '@/lib/dialog-queue';

import { deleteAccount, forgetNativeSession, getApiBase, getConfiguredApiBase, hasSessionHint, hasToken, isDemoMode, onOtherTabSignedOut, restoreGoogleSession, restoreNativeGoogleSession, revokeGoogleSession, setApiBase, setSessionExpiredHandler, setToken, setWebSession, verifyGoogleSession, verifyNativeGoogleSession, type DeleteAccountResult } from '@/lib/api';
import { clearV13Workspace, LocalDataNotCleared, type LocalDataPart } from '@/lib/v13/storage';
import { forgetAudio, keepAudio, restoreAudio } from '@/lib/audio-store';
import { INSTR, reserveNoteIds, setScoreContext, type Instrument, type Note } from '@/lib/music';
import { seedState } from './mock';
import { clearPendingDraft, peekSavedState, readPendingDraft, readSavedState, writeSavedState } from './persistence';


export type SectionState = 'ok' | 'edit' | 'exp' | 'none';

export type Practice = { speed: number; loop: { on: boolean; a: number; b: number } };

export type Section = {
  id: string;
  projectId: string;
  name: string;
  /** range in the source recording, seconds */
  a: number;
  b: number;
  /** ok = transcribed, edit = has edits, exp = audio expired, none = not transcribed yet */
  state: SectionState;
  /** original audio is still stored (owner consented and it has not expired) */
  stored: boolean;
  bpm: number;
  bars: number;
  notes: Note[];
  /** the transcription as it came back, before edits (the "recording" stays as heard) */
  origNotes: Note[];
  practice: Practice;
  /** local file picked or recorded by the user; null for demo sections */
  audioUri: string | null;
  /** key of the kept copy of the user's audio (lib/audio-store), so it survives reloads */
  audioKey?: string | null;
  /** built-in demo section: "ต้นฉบับ" may play a stand-in rendered from the notes */
  demo?: boolean;
  /** where this section starts inside audioUri, seconds */
  audioStart: number;
  /** written from scratch (no audio) */
  composed?: boolean;
  /** MIDI of ด in the middle octave (60 = C4 for ลายใหญ่; 58 = Bb3 for ลายเล็ก) */
  doMidi?: number;
  /** key into TUNINGS, e.g. "phin:yai", "guitar:standard" */
  tuningKey?: string;
  capo?: number;
  /** scale as pitch classes relative to ด; null/undefined = pentatonic ล ด ร ม ซ */
  scale?: number[] | null;
  /** server history job id and audio hash, once transcribed by the real API */
  serverJobId?: number | null;
  sha?: string | null;
  /** settings fixed when the section was first sent, so a retry never reads the current draft */
  pinned?: { capo?: number; lai: string; tuning: string; separation: Draft['separation']; fileName: string | null };
};

/** Point the note helpers (syllables, frets, scale) at this section's key and tuning. */
export function useSectionContext(sec: Section | undefined, instrument?: Instrument) {
  setScoreContext({ instrument, capo: sec?.capo, doMidi: sec?.doMidi, tuningKey: sec?.tuningKey, scale: sec?.scale });
}

export type ShareVis = 'private' | 'link' | 'public';

export type Project = {
  id: string;
  name: string;
  instrument: Instrument;
  /** length of the whole song, seconds (0 if unknown) */
  songLen: number;
  sectionIds: string[];
  updatedAt: number;
  share: { vis: ShareVis; token: string | null; revokedTokens: string[]; publicId?: string | null };
  /** cover colour pair for the project card */
  cover: [string, string];
};

export type Draft = {
  projectId: string | null;
  source: 'file' | 'record' | 'youtube';
  /** `video` = the picked file is a video clip, so the range picker shows its picture */
  audio: { uri: string; name: string; dur: number; video?: boolean } | null;
  audioHint?: { name: string; dur: number };
  sel: [number, number];
  sectionName: string;
  instrument: Instrument;
  lai: string;
  tuning: string;
  capo?: number;
  separation: 'auto' | 'off' | 'on';
  consent: boolean;
  storeAudio: boolean;
  youtubeUrl?: string;
};

export type ActiveJob = {
  /** '' until the server has the whole upload */
  jobId: string;
  sectionId: string;
  projectId: string;
  title: string;
  instrument: Instrument;
  apiBase: string;
  lai: string;
  tuning: string;
  capo?: number;
  separation: Draft['separation'];
  audioStart: number;
  startedAt: number;
};

export type User = { name: string; email: string; picture?: string } | null;

export type AppState = {
  user: User;
  /** false while a saved sign-in is still being checked with the server */
  sessionReady?: boolean;
  legacyAvailable?: boolean;
  projects: Record<string, Project>;
  sections: Record<string, Section>;
  /** most recently practised section, for "ฝึกต่อ" on the home screen */
  lastSectionId: string | null;
  /** transcriptions whose song is not made yet, oldest first */
  jobs: ActiveJob[];
  draft: Draft;
  /** first-use coach tips on/off */
  tips: boolean;
  /** tips the user dismissed one by one (key → true) */
  hiddenTips: Record<string, true>;
  /** API base URL in use; '' = demo mode */
  serverBase: string;
  /** the user turned the server off in Settings, so a reload must not bring it back */
  demoChosen?: boolean;
  /**
   * Speaker/headphone delay for this device, ms (SYNC-HP-PLAN Q3). Positive = highlight later.
   * null = the device default (see lib/latency.ts). Saved locally only, so it stays per device.
   */
  latencyMs: number | null;
  /** experimental: draw the vibrato (~) wave on the sheet */
  showVib: boolean;
};

let state: AppState = seedState();
const listeners = new Set<() => void>();
let saveChain = Promise.resolve();
let hydrated = false;

type Workspace = Pick<AppState, 'projects' | 'sections' | 'lastSectionId' | 'draft' | 'jobs'>;
/** Older saves kept one job. */
type SavedWorkspace = Omit<Workspace, 'jobs'> & { jobs?: ActiveJob[]; activeJob?: ActiveJob | null };
let workspaces: Record<string, SavedWorkspace> = {};
/** The saved text this tab last read or wrote. */
let lastSaved: string | null = null;
/** Counts this tab's saves. Every save lists the last one it knew of each tab, so a tab can tell that its own was written over. */
const tabId = Math.random().toString(36).slice(2, 8);
let saves = 0;
let knownSaves: Record<string, number> = {};
let activeWorkspace = 'locked';

function freshWorkspace(): Workspace {
  const seed = seedState();
  return { projects: seed.projects, sections: seed.sections, lastSectionId: seed.lastSectionId, jobs: [], draft: seed.draft };
}

function workspaceFor(user: User, server: string): string {
  if (!server) return 'demo';
  return user ? `account:${server}:${user.email.trim().toLowerCase()}` : `guest:${server}`;
}

function saveWorkspace() {
  if (activeWorkspace === 'locked') return;
  const { audio, audioHint, consent, ...draftSettings } = state.draft;
  workspaces[activeWorkspace] = {
    projects: state.projects, sections: state.sections, lastSectionId: state.lastSectionId,
    jobs: state.jobs,
    draft: { ...draftSettings, audio: null, consent: false, audioHint: audio ? { name: audio.name, dur: audio.dur } : audioHint },
  };
}

const jobsOf = ({ jobs, activeJob }: SavedWorkspace) => jobs ?? (activeJob ? [activeJob] : []);

/** Every tab saves everyone's sections and jobs, so take in what another tab saved before writing over it. */
function takeOtherTab() {
  const text = peekSavedState();
  if (!text || text === lastSaved) return;
  lastSaved = text;
  const { workspaces: theirs, saves: known } = JSON.parse(text) as { workspaces?: Record<string, SavedWorkspace>; saves?: Record<string, number> };
  if (!theirs) return;
  knownSaves = known ?? {};
  workspaces = theirs;
  const shown = theirs[activeWorkspace];
  if (!shown) return;
  // An address of kept audio works only in the tab that made it, so this tab keeps the one it has.
  const sections = Object.fromEntries(Object.entries(shown.sections).map(([id, section]) =>
    [id, { ...section, audioUri: state.sections[id]?.audioUri ?? (section.audioUri?.startsWith('blob:') ? null : section.audioUri) }]));
  // Both saved at the same moment and theirs came last, without ours: what it lacks was lost, not deleted.
  const ours: Pick<AppState, 'projects' | 'sections' | 'jobs'> = known && (known[tabId] ?? 0) < saves ? state : { projects: {}, sections: {}, jobs: [] };
  const jobs = jobsOf(shown);
  state = {
    ...state, projects: { ...ours.projects, ...shown.projects }, sections: { ...ours.sections, ...sections }, lastSectionId: shown.lastSectionId,
    jobs: [...jobs, ...ours.jobs.filter((job) => !jobs.some(({ sectionId }) => sectionId === job.sectionId))],
  };
  reserveNoteIds(Object.values(sections).flatMap((section) => [...section.notes, ...section.origNotes]));
}

function switchWorkspace(user: User, server: string) {
  const target = workspaceFor(user, server);
  if (target === activeWorkspace) return;
  if (hydrated) takeOtherTab();
  saveWorkspace();
  activeWorkspace = target;
  const { activeJob: _activeJob, ...selected }: SavedWorkspace = workspaces[target] ?? freshWorkspace();
  state = { ...state, ...selected, jobs: jobsOf(workspaces[target] ?? selected), draft: { ...seedState().draft, ...selected.draft } };
  reserveNoteIds(Object.values(state.sections).flatMap((section) => [...section.notes, ...section.origNotes]));
  void restoreKeptAudio(target);
}


/** Read saved work from this device. Never waits for the network; `restoreSession` signs the user back in after it. */
export async function hydrateState(): Promise<void> {
  if (hydrated) return;
  const raw = await readSavedState();
  lastSaved = raw;
  if (raw) {
    const saved = JSON.parse(raw) as Partial<AppState>;
    if (!saved.projects || !saved.sections || typeof saved.serverBase !== 'string') throw new Error('Invalid saved state');
    // Older browser installs saved an empty demo URL. Adopt the configured
    // server without discarding their separate demo workspace, unless the user chose demo mode.
    setApiBase(saved.serverBase || (saved.demoChosen ? '' : getConfiguredApiBase()));
    const savedData = saved as Partial<AppState> & { workspaces?: Record<string, SavedWorkspace>; saves?: Record<string, number> };
    knownSaves = savedData.saves ?? {};
    workspaces = savedData.workspaces ?? {
      legacy: {
        projects: saved.projects, sections: saved.sections, lastSectionId: saved.lastSectionId ?? null,
        draft: { ...seedState().draft, ...saved.draft, audio: null, consent: false },
      },
    };
    state = {
      ...state,
      ...saved,
      ...freshWorkspace(),
      serverBase: getApiBase(),
      user: null,
      legacyAvailable: Boolean(workspaces.legacy),
    };
    for (const workspace of Object.values(workspaces)) {
      for (const sec of Object.values(workspace.sections)) {
        if (sec.audioUri?.startsWith('blob:')) sec.audioUri = null;
      }
    }
  }
  hydrated = true;
}

/** Sign back in and open that account's work. Slow when the server sleeps, so the app is already on screen. */
export async function restoreSession(): Promise<void> {
  const server = getApiBase();
  // The user may have signed in, or changed the server, while this waited: that choice wins.
  const stale = () => Boolean(state.user) || server !== getApiBase();
  const hinted = hasSessionHint();
  const session = await restoreGoogleSession().catch(() => null);
  if (hinted && !hasSessionHint() && !stale()) tellSessionEnded();
  if (session && !stale()) {
    setWebSession(session.session_id);
    state = { ...state, user: { name: session.name || session.email.split('@')[0], email: session.email, picture: session.picture } };
  }
  const native = await restoreNativeGoogleSession().catch(() => null);
  if (native && !stale()) {
    setToken(native.token);
    state = { ...state, user: { name: native.name || native.email.split('@')[0], email: native.email, picture: native.picture } };
  }
  switchWorkspace(state.user, getApiBase());
  setState({ sessionReady: true });
}

/** Bring back every kept audio file after a reload (web: IndexedDB → fresh blob URL). */
async function restoreKeptAudio(workspace: string) {
  const byKey = new Map<string, string | null>();
  for (const sec of Object.values(state.sections)) {
    if (!sec.audioKey) continue;
    if (!byKey.has(sec.audioKey)) byKey.set(sec.audioKey, await restoreAudio(sec.audioKey, sec.audioUri));
    const uri = byKey.get(sec.audioKey) ?? null;
    if (workspace === activeWorkspace && uri !== sec.audioUri && state.sections[sec.id]) updateSection(sec.id, { audioUri: uri });
  }
}

const keyByUri = new Map<string, string>();

/**
 * Keep the audio behind a section (picked file or recording) so "ต้นฉบับ" survives reloads.
 * Sections made from the same file share one stored copy.
 */
export async function attachAudio(sectionId: string, uri: string, name?: string) {
  const workspace = activeWorkspace;
  try {
    const key = state.sections[sectionId]?.audioKey ?? keyByUri.get(uri) ?? newId('a');
    keyByUri.set(uri, key);
    const kept = await keepAudio(key, uri, name);
    if (workspace === activeWorkspace && state.sections[sectionId]) updateSection(sectionId, { audioUri: kept.uri, audioKey: key });
  } catch (e) {
    console.warn('Melodify: could not keep the audio for later', e);
    if (workspace === activeWorkspace && state.sections[sectionId]) updateSection(sectionId, { audioUri: uri });
  }
}

export const getState = () => state;

export function setState(update: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  if (hydrated) takeOtherTab();
  const patch = typeof update === 'function' ? update(state) : update;
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
  if (hydrated) {
    saveWorkspace();
    const { tips, hiddenTips, serverBase, demoChosen, latencyMs, showVib } = state;
    const { [tabId]: _before, ...others } = knownSaves;
    // shortcut: only the last 20 tabs are listed; list more if people ever keep that many open
    knownSaves = { ...Object.fromEntries(Object.entries(others).slice(-19)), [tabId]: ++saves };
    const data = JSON.stringify({
      projects: {},
      sections: {},
      tips,
      hiddenTips,
      serverBase,
      demoChosen,
      latencyMs,
      showVib,
      workspaces,
      saves: knownSaves,
    });
    saveChain = saveChain.catch(() => undefined).then(() => {
      const written = writeSavedState(data);
      // Known at once: a change made before the promise settles must not take this for another tab's save.
      lastSaved = peekSavedState();
      return written;
    }).catch((error) => {
      console.error('Melodify: saving local work failed', error);
      notify(currentText('errSaveLocal'), currentText('errSaveDetail'));
    });
  }
}

/** The owner explicitly moves older local work into the currently selected workspace. */
export function recoverLegacyWorkspace(): boolean {
  const legacy = workspaces.legacy;
  if (!legacy || (state.serverBase && !state.user)) return false;
  const projectIds: Record<string, string> = {};
  const sectionIds: Record<string, string> = {};
  for (const id of Object.keys(legacy.projects)) {
    projectIds[id] = state.projects[id] ? newId('p') : id;
  }
  for (const id of Object.keys(legacy.sections)) {
    sectionIds[id] = state.sections[id] ? newId('s') : id;
  }
  const projects = { ...state.projects };
  const sections = { ...state.sections };
  for (const [id, project] of Object.entries(legacy.projects)) {
    const nextId = projectIds[id];
    projects[nextId] = { ...project, id: nextId, sectionIds: project.sectionIds.map((sectionId) => sectionIds[sectionId] ?? sectionId) };
  }
  for (const [id, section] of Object.entries(legacy.sections)) {
    const nextId = sectionIds[id];
    sections[nextId] = { ...section, id: nextId, projectId: projectIds[section.projectId] ?? section.projectId };
  }
  const existingDraft = state.draft;
  const draftIsEmpty = !existingDraft.audio && !existingDraft.audioHint && !existingDraft.consent
    && existingDraft.sectionName === seedState().draft.sectionName && existingDraft.projectId === null;
  const draft = draftIsEmpty ? {
    ...seedState().draft, ...legacy.draft, audio: null, consent: false,
    projectId: legacy.draft.projectId ? projectIds[legacy.draft.projectId] ?? legacy.draft.projectId : null,
  } : existingDraft;
  if (draftIsEmpty) delete workspaces.legacy;
  else workspaces.legacy = { projects: {}, sections: {}, lastSectionId: null, draft: legacy.draft };
  setState({ projects, sections, draft, legacyAvailable: !draftIsEmpty });
  void restoreKeptAudio(activeWorkspace);
  return true;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Subscribe to a slice. Keep selectors cheap and return stable references (no new objects). */
export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

// ------------------------------------------------------------ actions

const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function updateProject(id: string, patch: Partial<Project>) {
  setState((s) => (s.projects[id] ? { projects: { ...s.projects, [id]: { ...s.projects[id], ...patch, updatedAt: Date.now() } } } : {}));
}

export function updateSection(id: string, patch: Partial<Section>) {
  setState((s) => {
    if (!s.sections[id]) return {}; // deleted meanwhile, maybe in another tab
    const sec = { ...s.sections[id], ...patch };
    const p = s.projects[sec.projectId];
    return {
      sections: { ...s.sections, [id]: sec },
      projects: p ? { ...s.projects, [p.id]: { ...p, updatedAt: Date.now() } } : s.projects,
    };
  });
}

export function setPractice(id: string, patch: Partial<Practice>) {
  const sec = state.sections[id];
  updateSection(id, { practice: { ...sec.practice, ...patch } });
  setState({ lastSectionId: id });
}

export function addProject(name: string, instrument: Instrument): Project {
  const p: Project = {
    id: newId('p'), name, instrument, songLen: 0, sectionIds: [], updatedAt: Date.now(),
    share: { vis: 'private', token: null, revokedTokens: [], publicId: null }, cover: ['#5b4cf0', '#34c9a5'],
  };
  setState((s) => ({ projects: { ...s.projects, [p.id]: p } }));
  return p;
}

export function addSection(projectId: string, init: Partial<Section> & Pick<Section, 'name'>): Section {
  const sec: Section = {
    id: newId('s'), projectId, a: 0, b: 0, state: 'none', stored: false, bpm: 72, bars: 4,
    notes: [], origNotes: [], practice: { speed: 1, loop: { on: false, a: 0, b: 4 } },
    audioUri: null, audioStart: 0, ...init,
  };
  setState((s) => {
    const p = s.projects[projectId];
    return {
      sections: { ...s.sections, [sec.id]: sec },
      projects: { ...s.projects, [projectId]: { ...p, sectionIds: [...p.sectionIds, sec.id], updatedAt: Date.now() } },
    };
  });
  if (sec.audioUri) void attachAudio(sec.id, sec.audioUri, state.draft.audio?.name);
  return sec;
}

/** Whether any song, also one another tab made, plays this kept audio. */
export function isAudioUsed(key: string): boolean {
  takeOtherTab();
  return audioReferencedElsewhere(key, new Set());
}

/** Saved workspaces can share an audio key after work is recovered or copied. */
function audioReferencedElsewhere(key: string, removedIds: Set<string>): boolean {
  if (Object.values(state.sections).some((section) => !removedIds.has(section.id) && section.audioKey === key)) return true;
  return Object.entries(workspaces).some(([workspaceId, workspace]) =>
    workspaceId !== activeWorkspace && Object.values(workspace.sections).some((section) => section.audioKey === key));
}

export function removeSection(id: string) {
  const gone = state.sections[id];
  if (!gone) return;
  if (gone.audioKey && !audioReferencedElsewhere(gone.audioKey, new Set([id]))) {
    void forgetAudio(gone.audioKey, gone.audioUri);
  }
  setState((s) => {
    const sec = s.sections[id];
    const p = s.projects[sec.projectId];
    const { [id]: _gone, ...rest } = s.sections;
    return {
      sections: rest,
      projects: { ...s.projects, [p.id]: { ...p, sectionIds: p.sectionIds.filter((x) => x !== id) } },
      lastSectionId: s.lastSectionId === id ? null : s.lastSectionId,
    };
  });
}

/** Remove a project and its sections from this device. */
export function removeProject(id: string) {
  const project = state.projects[id];
  if (!project) return;
  const removed = new Set(Object.values(state.sections).filter((section) => section.projectId === id).map((section) => section.id));
  const audio = new Map<string, string | null>();
  for (const section of Object.values(state.sections)) {
    if (removed.has(section.id) && section.audioKey && !audioReferencedElsewhere(section.audioKey, removed)) {
      audio.set(section.audioKey, section.audioUri);
    }
  }
  setState((s) => {
    const { [id]: _project, ...projects } = s.projects;
    const sections = Object.fromEntries(Object.entries(s.sections).filter(([, section]) => section.projectId !== id));
    return { projects, sections, lastSectionId: s.lastSectionId && removed.has(s.lastSectionId) ? null : s.lastSectionId,
      draft: s.draft.projectId === id ? { ...s.draft, projectId: null } : s.draft };
  });
  for (const [key, uri] of audio) void forgetAudio(key, uri);
}

export function moveSection(id: string, delta: -1 | 1) {
  const sec = state.sections[id];
  const p = state.projects[sec.projectId];
  const ids = [...p.sectionIds];
  const i = ids.indexOf(id);
  const j = i + delta;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  updateProject(p.id, { sectionIds: ids });
}

export function updateDraft(patch: Partial<Draft>) {
  setState((s) => ({ draft: { ...s.draft, ...patch } }));
}

export function resetDraft(projectId: string | null) {
  const project = projectId ? state.projects[projectId] : undefined;
  const draft = seedState().draft;
  if (project) {
    const cfg = INSTR[project.instrument];
    const tuning = (cfg.lai as Record<string, readonly [string, string]>)[cfg.defLai][1];
    Object.assign(draft, { instrument: project.instrument, lai: cfg.defLai, tuning, sectionName: currentText('sectionNumber', { n: project.sectionIds.length + 1 }) });
  }
  setState({ draft: { ...draft, projectId } });
}

/** Speaker delay for this device in ms (step 10, clamped to ±500); null = back to the default. */
export function setLatency(ms: number | null) {
  setState({ latencyMs: ms === null ? null : Math.max(-500, Math.min(500, Math.round(ms / 10) * 10)) });
}

export function setShowVib(on: boolean) {
  setState({ showVib: on });
}

export function hideTip(key: string) {
  setState((s) => ({ hiddenTips: { ...s.hiddenTips, [key]: true } }));
}

function notify(title: string, body: string) {
  showAlert({ title, message: body });
}

/**
 * Sign in without Google: only the offline demo mode (no server set, nothing leaves the device).
 * With a server, sign-in is always a real Google account (GoogleButton), also on localhost: the old
 * MELODIFY_DEV_LOGIN_EMAIL mock account is no longer used.
 */
export async function signIn(): Promise<boolean> {
  if (isDemoMode()) {
    const user = { name: 'กานต์', email: 'kan@msu.ac.th' };
    switchWorkspace(user, getApiBase());
    setState({ user });
    return true;
  }
  notify(currentText('accountSignInToMelodify'), currentText('accountSignInWithGoogleTo'));
  return false;
}

function clearSignIn() {
  setToken(null);
  switchWorkspace(null, getApiBase());
  setState({ user: null });
}

export function setActiveJob(job: ActiveJob) {
  setState((s) => ({ jobs: [...s.jobs.filter(({ sectionId }) => sectionId !== job.sectionId), job] }));
}

export function clearActiveJob(sectionId: string) {
  setState((s) => ({ jobs: s.jobs.filter((job) => job.sectionId !== sectionId) }));
}

/** Forget everyone's sections, kept audio and unsent upload, as clearing the v1.3 songs does; failures go into `failed`. */
async function forgetLocalWork(failed: LocalDataPart[]) {
  takeOtherTab();
  const audio = new Map<string, string | null>();
  for (const { sections } of [...Object.values(workspaces), state]) {
    for (const { audioKey, audioUri } of Object.values(sections)) if (audioKey) audio.set(audioKey, audioUri);
  }
  const draft = await readPendingDraft().catch(() => null);
  const draftKey = draft?.match(/"audioKey":"([^"]+)"\}$/)?.[1];
  if (draftKey) audio.set(draftKey, null);
  for (const [key, uri] of audio) await forgetAudio(key, uri).catch(() => failed.push('audio'));
  await clearPendingDraft().catch(() => failed.push('projects'));
  workspaces = {};
  state = { ...state, legacyAvailable: false };
}

/** Clear v1.3 projects and media; what stays on the device goes into `failed`. */
function clearStudioData(failed: LocalDataPart[]) {
  return clearV13Workspace().catch((e: unknown) => {
    failed.push(...(e instanceof LocalDataNotCleared ? e.parts : ['projects', 'audio'] as const));
  });
}

/**
 * Delete every local project, section and kept audio, keeping the account signed in.
 * Rejects with LocalDataNotCleared, after clearing what it can, when something stays on the device.
 */
export async function wipeLocalData(): Promise<void> {
  const failed: LocalDataPart[] = [];
  await forgetLocalWork(failed);
  setState({ projects: {}, sections: {}, lastSectionId: null, jobs: [], draft: seedState().draft });
  await clearStudioData(failed);
  if (failed.length) throw new LocalDataNotCleared(failed);
}

/**
 * Permanently delete the server account (when signed in to a server) and wipe all local data & session.
 * `notCleared` lists what stayed on the device after the account was deleted.
 */
export async function deleteAccountAndData(): Promise<DeleteAccountResult & { notCleared?: LocalDataPart[] }> {
  let result: DeleteAccountResult = { ok: true, status: 'deleted' };
  if (getApiBase() && hasToken()) {
    result = await deleteAccount();
  }
  const failed: LocalDataPart[] = [];
  await forgetLocalWork(failed);
  activeWorkspace = 'locked'; // or the switch below would save the deleted account's work again
  await forgetNativeSession().catch(() => undefined);
  setToken(null);
  switchWorkspace(null, getApiBase());
  setState({ projects: {}, sections: {}, lastSectionId: null, jobs: [], user: null });
  await clearStudioData(failed);
  return failed.length ? { ...result, notCleared: [...new Set(failed)] } : result;
}

/** Delete every local project, section and kept audio, and end the session on this device. */
export async function wipeEverything(): Promise<void> {
  const failed: LocalDataPart[] = [];
  await forgetLocalWork(failed);
  await revokeGoogleSession().catch(() => undefined);
  setToken(null);
  setState({ projects: {}, sections: {}, lastSectionId: null, jobs: [], draft: seedState().draft, user: null });
  await clearStudioData(failed);
  if (failed.length) throw new LocalDataNotCleared(failed);
}

export async function signOut() {
  const user = state.user;
  const server = getApiBase();
  await revokeGoogleSession();
  if (state.user === user && getApiBase() === server) clearSignIn();
}

/** The account's songs just left the screen: say why, and that they are safe. */
function tellSessionEnded() {
  showConfirm({
    title: currentText('sessionEndedTitle'), message: currentText('sessionEndedDetail'), tone: 'warn',
    confirmLabel: currentText('btnLogin'), // Loaded when pressed: this store is also used where no router exists.
    onConfirm: () => void import('expo-router').then(({ router }) => router.push('/sign-in')),
  });
}

setSessionExpiredHandler(() => {
  switchWorkspace(null, getApiBase());
  setState({ user: null });
  tellSessionEnded();
});

// Signed out in another tab: this one puts the account's work away too, instead of showing it until its next request.
onOtherTabSignedOut(() => { if (state.user) clearSignIn(); });

export async function signInWithGoogle(credential: string, remember: boolean, signal: AbortSignal) {
  const server = getApiBase();
  const { email, name, picture, session_id: sessionId } = await verifyGoogleSession(credential, remember, signal);
  if (signal.aborted || server !== getApiBase()) return;
  setWebSession(sessionId);
  const user = { name: name || email.split('@')[0], email, picture };
  switchWorkspace(user, server);
  setState({ user });
}

export async function signInWithNativeGoogle(credential: string, remember: boolean) {
  const server = getApiBase();
  const session = await verifyNativeGoogleSession(credential, remember);
  if (server !== getApiBase()) return;
  setToken(session.token);
  const user = { name: session.name || session.email.split('@')[0], email: session.email, picture: session.picture };
  switchWorkspace(user, server);
  setState({ user });
}

/** Change the server address at runtime ('' = demo mode). Signs out, since tokens belong to a server. */
export function setServer(url: string) {
  void forgetNativeSession().catch(() => undefined);
  clearSignIn();
  setApiBase(url);
  switchWorkspace(null, getApiBase());
  setState({ serverBase: getApiBase(), demoChosen: !getApiBase() });
}
