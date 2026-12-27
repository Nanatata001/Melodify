/**
 * Client for the Melodify FastAPI worker (worker/melodify/server.py), mirroring web/src/api.ts.
 *
 * Base URL: EXPO_PUBLIC_MELODIFY_API_BASE at build time, or set at runtime in บัญชี → เซิร์ฟเวอร์.
 * Empty base = demo mode (mock transcription, nothing leaves the device).
 * Auth: a real Google Sign-In session only (web cookie session or Android native session), also when
 * the server runs on localhost. The worker's old MELODIFY_DEV_LOGIN_EMAIL mock account is not used.
 */
import { friendlyError, jobLost, isJobLost } from '@/lib/v13/friendly-error';
import { makeId } from '@/lib/id';
import { currentText } from '@/lib/v13/i18n';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import type { Note } from './music';

export type LegatoMarker = 'h' | 'p' | '~' | null;
export type PhinLai = 'yai' | 'noi';

/** Mirror of worker/melodify/events.py */
export type PitchContourEvent = {
  start_ms: number;
  end_ms: number;
  midi_pitch: number;
  confidence: number;
  legato_marker: LegatoMarker;
  legato_confidence?: number | null;
  legato_source?: 'ai' | 'user' | null;
  /** Which player/instrument line (e.g. two guitars); parts are fingered independently. */
  part?: number | null;
  /** 'pair': one of two strings plucked together an octave apart (phin lai). */
  voice_role?: 'pair' | null;
  tremolo?: boolean | null;
  tremolo_confidence?: number | null;
  tremolo_source?: 'ai' | 'user' | null;
  tremolo_rate_hz?: number | null;
  tremolo_strokes?: number | null;
  legato_group_id?: number | null;
  legato_cluster?: boolean | null;
};

export type TranscriptionResult = {
  capo?: number;
  events: PitchContourEvent[];
  instrument: string;
  estimated_bpm: number | null;
  detected_root_midi: number | null;
  timings_ms: Record<string, number>;
};

export type QueueStatus = {
  status: 'queued' | 'running' | 'done' | 'error';
  step: string;
  step_th: string;
  position: number | null;
  eta_s: number | null;
  result?: { job_id: number; sha: string; cached: boolean; result: TranscriptionResult; suggested_phin_lai?: PhinLai };
  error?: string;
  /** client only: how much of the audio has been sent, 0–1, before the job is queued */
  upload?: number;
};

export function queueEtaSeconds(sec: number | null | undefined) {
  return sec != null && Number.isFinite(sec) && sec >= 2 ? Math.round(sec) : null;
}

export type Health = {
  ok: boolean;
  auth_configured?: boolean;
  dev_login?: boolean;
  device?: string;
  queue?: { queued: number; running: number; workers: number; avg_job_s: number };
  youtube_import_enabled?: boolean;
  /** false: this server cannot pull one instrument out of a band recording */
  separation?: boolean;
  /** Longest audio this server can transcribe at once, in seconds; it follows the server's memory. */
  max_segment_s?: number;
};

export type DeleteAccountResult = {
  ok: boolean;
  status: 'deleted' | 'pending';
  deleted_jobs?: number;
  cancelled_queue_jobs?: number;
};

export type YoutubePreview = {
  url: string;
  video_id?: string;
  title: string;
  duration_s: number;
  audio_url: string;
  mime_type?: string;
  thumbnail?: string;
};

export class YoutubeBotCheckError extends Error {
  readonly code = 'YOUTUBE_BOT_CHECK';
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'YoutubeBotCheckError';
    this.status = status;
  }
}

export type CommunityRank = {
  level: number;
  name: string;
  accepted_edits: number;
  next: { accepted_edits: number; name: string } | null;
};

export type CommunityProfile = { display_name: string | null; rank: CommunityRank };

export type CommunitySummary = {
  id: string;
  title: string;
  instrument: 'phin' | 'guitar';
  author_name: string;
  author_rank: CommunityRank;
  likes: number;
  liked: boolean;
  pending_suggestions: number;
  section_count: number;
  status: 'ai_transcribed' | 'creator_edited';
  updated_at: number;
};

export type CommunitySection = {
  id: string;
  name: string;
  bpm: number;
  bars: number;
  state: 'ok' | 'edit' | 'exp' | 'none';
  notes: Note[];
};

export type CommunityProject = CommunitySummary & {
  snapshot: { instrument: 'phin' | 'guitar'; sections: CommunitySection[] };
};

export type CommunitySuggestion = {
  id: string;
  section_id: string;
  note_id: number;
  original: Partial<Pick<Note, 'midi' | 's' | 'tag' | 'dur' | 'guitarTechnique'>>;
  proposed: Partial<Pick<Note, 'midi' | 's' | 'tag' | 'dur' | 'guitarTechnique'>>;
  reason: string;
  status: 'pending' | 'accepted' | 'rejected';
  created_at: number;
  author_name: string;
  author_rank: CommunityRank;
};

/** Must match the disclosure shown in the consent card; bump both when the wording changes. */
export const CONSENT_VERSION = 'melodify-app-2026-12-25-v4';

const googleApiBase = (process.env.EXPO_PUBLIC_MELODIFY_API_BASE ?? '').trim().replace(/\/+$/, '');
let base = googleApiBase;
type GoogleSession = { email: string; session_id: string; name?: string; picture?: string };
type NativeSession = { email: string; token: string; name?: string; picture?: string };
const NATIVE_SESSION_KEY = 'melodify.native.session';
/**
 * Web only: set after a successful Google sign-in, cleared on sign-out or an expired session. The app
 * probes GET /api/auth/me on start only when it is set, so signed-out visits do not log 401s.
 */
const SESSION_HINT_KEY = 'melodify.session.hint';

function webStorage(): Storage | null {
  try {
    return Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function hasSessionHint(): boolean {
  return webStorage()?.getItem(SESSION_HINT_KEY) === '1';
}

/** Browsers tell the other tabs when one of them removes the hint. */
export function onOtherTabSignedOut(listener: () => void) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  window.addEventListener?.('storage', ({ key, newValue }) => { if (key === SESSION_HINT_KEY && !newValue) listener(); });
}

function setSessionHint(on: boolean) {
  const store = webStorage();
  if (!store) return;
  if (on) store.setItem(SESSION_HINT_KEY, '1');
  else store.removeItem(SESSION_HINT_KEY);
}
let token: string | { sessionId: string } | null = null;
let sessionGeneration = 0;
const sessionListeners = new Set<() => void>();
let onSessionExpired: (() => void) | undefined;
let onQueueJobStarted: ((queueId: string) => void) | undefined;

export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

export function setQueueJobStartedHandler(handler: ((queueId: string) => void) | undefined) {
  onQueueJobStarted = handler;
}

function sessionChanged() {
  sessionGeneration++;
  sessionListeners.forEach((listener) => listener());
}

export function subscribeApiSession(listener: () => void) {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

export function isLocalServerUrl(url: string): boolean {
  try {
    return LOCAL_HOST_RE.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Accept https://…, or plain http for localhost and home-network addresses (the home PC). */
export function normalizeBase(url: string): string {
  const t = url.trim().replace(/\/+$/, '');
  if (!t) return '';
  const m = t.match(/^(https?):\/\/([^/:?#]+)(:\d+)?(\/[^?#]*)?$/i);
  if (!m) throw new Error(currentText('errUrl'));
  const [, scheme, host] = m;
  const local = LOCAL_HOST_RE.test(host);
  if (scheme.toLowerCase() === 'http' && !local) throw new Error(currentText('errHttps'));
  return t;
}

const warmedUrls = new Set<string>();

/** Fire-and-forget health ping on app start so sleeping hosts (e.g. Render free tier) wake early. */
export function warmUpServer(url = base || googleApiBase): void {
  const target = url.trim().replace(/\/+$/, '');
  if (!target || isLocalServerUrl(target) || warmedUrls.has(target)) return;
  warmedUrls.add(target);
  void fetch(`${target}/api/health`, { method: 'GET' }).catch(() => {
    warmedUrls.delete(target);
  });
}

const WAKE_RETRY_STATUSES = new Set([502, 503, 504]);
/** A queued job keeps running through a dropped connection: about 30 s of retries before giving up. */
export const POLL_ATTEMPTS = 8;

export function waitDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const e = new Error('cancelled');
      e.name = 'AbortError';
      reject(e);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      const e = new Error('cancelled');
      e.name = 'AbortError';
      reject(e);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Wait and ask again while the server answers 429; past the deadline the 429 itself is returned. */
export async function pollWithRateLimit(run: () => Promise<Response>, signal?: AbortSignal, deadline = Infinity): Promise<Response> {
  for (;;) {
    const res = await run();
    if (res.status !== 429 || Date.now() >= deadline) return res;
    const value = res.headers?.get('Retry-After');
    const seconds = value && /^\d+$/.test(value) ? Number(value) : NaN;
    const date = value ? Date.parse(value) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Number.isFinite(date) ? date - Date.now() : 5000;
    await waitDelay(Math.max(1000, Math.min(60_000, delay)), signal);
  }
}

export async function retryWhileWaking(
  run: () => Promise<Response>,
  opts: { signal?: AbortSignal; onWaking?: (attempt: number) => void; maxAttempts?: number; polling?: boolean } = {},
): Promise<Response> {
  const maxAttempts = opts.maxAttempts ?? 5;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await run();
      // The job itself is fine when only the question about it fails: ask again, then count as unreachable.
      if (opts.polling && res.status >= 500) throw new TypeError('Failed to fetch');
      if (!WAKE_RETRY_STATUSES.has(res.status) || attempt >= maxAttempts) return res;
    } catch (e) {
      if ((e instanceof Error && e.name === 'AbortError') || !isUnreachable(e) || attempt >= maxAttempts) throw e;
    }
    opts.onWaking?.(attempt);
    await waitDelay(Math.min(2000 * attempt, 5000), opts.signal);
  }
}

export function setApiBase(url: string) {
  const normalized = normalizeBase(url);
  const changed = normalized !== base;
  base = normalized;
  if (changed) sessionChanged();
}
export const getApiBase = () => base;
export const getConfiguredApiBase = () => googleApiBase;
export const isDemoMode = () => !base;

export function setToken(t: string | null) {
  token = t;
  sessionChanged();
}
export function setWebSession(sessionId: string) {
  token = { sessionId };
  sessionChanged();
}
export const hasToken = () => Boolean(token);
export const hasStorageSession = () => Boolean(base && token && (typeof token === 'object' || token.startsWith('mn_')));
/** Auth headers for direct fetch calls (queue upload, stem audio): the signed-in session, or none. */
export function getAuthHeaders(): Record<string, string> {
  if (!token) return {};
  if (typeof token === 'object') return { 'X-Melodify-Session': token.sessionId };
  return { Authorization: `Bearer ${token}` };
}
export const getSessionGeneration = () => sessionGeneration;
export function forgetNativeSession() {
  if (Platform.OS === 'android') return SecureStore.deleteItemAsync(NATIVE_SESSION_KEY);
  return Promise.resolve();
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = '';
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') msg = body.detail;
    } catch {
      /* not JSON */
    }
    throw new Error(friendlyError({ status: res.status, message: msg }, currentText));
  }
  return res.json() as Promise<T>;
}

/** Cloudflare's proxy refuses bodies over 100 MB; the worker itself takes 120 MB (MELODIFY_MAX_UPLOAD_MB). */
const maxUploadBytes = () => (isLocalServerUrl(base) ? 120 : 100) * 1024 * 1024;

/** Reject audio the server would refuse, before the user waits for it to be sent. */
export function checkUploadSize(part: unknown) {
  if (typeof Blob !== 'undefined' && part instanceof Blob && part.size > maxUploadBytes()) throw new Error(currentText('errTooLarge'));
}

/** POST that reports how much was sent (0–1). fetch cannot, so the web uses XMLHttpRequest. */
export function postWithProgress(url: string, init: RequestInit, onSent: (fraction: number) => void): Promise<Response> {
  if (Platform.OS !== 'web' || typeof XMLHttpRequest === 'undefined') return fetch(url, init);
  return new Promise((resolve, reject) => {
    const { signal } = init;
    const aborted = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
    if (signal?.aborted) { reject(aborted()); return; }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    xhr.open(init.method ?? 'POST', url);
    xhr.withCredentials = init.credentials === 'include';
    new Headers(init.headers).forEach((value, key) => xhr.setRequestHeader(key, value));
    xhr.upload.onprogress = (event) => { if (event.lengthComputable && event.total) onSent(event.loaded / event.total); };
    xhr.onload = () => resolve(new Response(xhr.status === 204 ? null : xhr.responseText, { status: xhr.status }));
    xhr.onerror = () => reject(new TypeError('Failed to fetch'));
    xhr.onabort = () => reject(aborted());
    xhr.onloadend = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort);
    xhr.send(init.body as XMLHttpRequestBodyInit);
  });
}

/** Tell the server to drop a job the user gave up on, so the next one does not wait behind it. */
export function cancelQueueJob(queueId: string): void {
  if (!token) return;
  void authed(`/api/queue/jobs/${encodeURIComponent(queueId)}`, { method: 'DELETE' }).catch(() => undefined);
}

/** json() for a status poll: 404 there means the job is gone, not a bad address. */
function pollJson(res: Response): Promise<unknown> {
  if (res.status === 404) throw jobLost(friendlyError({ status: 404 }, currentText));
  return json<unknown>(res);
}

function authed(path: string, init: RequestInit = {}, send: (url: string, init: RequestInit) => Promise<Response> = fetch) {
  const activeToken = token;
  const activeBase = base;
  if (!activeToken) throw new Error(currentText('errSendLogin'));
  const headers = new Headers(init.headers);
  const cookieSession = typeof activeToken === 'object';
  if (cookieSession) headers.set('X-Melodify-Session', activeToken.sessionId);
  else headers.set('Authorization', `Bearer ${activeToken}`);
  return send(`${activeBase}${path}`, { ...init, headers, credentials: cookieSession ? 'include' : 'omit' }).then((res) => {
    if (res.status === 401 && token === activeToken && base === activeBase) {
      token = null;
      sessionChanged();
      setSessionHint(false);
      onSessionExpired?.();
      throw new Error(currentText('errSignAgain'));
    }
    return res;
  });
}

/** Experimental private cloud storage uses only an established revocable session. */
export function cloudStorageRequest(path: string, init: RequestInit = {}) {
  if (path !== '/api/auth/storage-identity' && !/^\/api\/private-projects(?:\/[A-Za-z0-9_-]{1,80})?(?:\?after=[A-Za-z0-9_-]{1,80})?$/.test(path)) {
    throw new Error('Invalid storage API path');
  }
  if (!token || (typeof token === 'string' && !token.startsWith('mn_'))) {
    throw new Error(currentText('accountSignInWithGoogleTo'));
  }
  return authed(path, { ...init, redirect: 'error' });
}

export function projectApiRequest(path: string, init: RequestInit = {}) {
  if (!/^\/api\/(?:projects\/(?:v13(?:\/[A-Za-z0-9_-]{1,80})?|[A-Za-z0-9_-]{1,80}\/shares)|shares\/[A-Za-z0-9_-]{1,80})$/.test(path)) {
    throw new Error('Invalid project API path');
  }
  if (!hasStorageSession()) throw new Error('Project API requires a signed-in session');
  return authed(path, { ...init, redirect: 'error' });
}

export async function verifyGoogleSession(credential: string, remember: boolean, signal: AbortSignal) {
  if (!googleApiBase || base !== googleApiBase) {
    throw new Error(currentText('errGoogleServer'));
  }
  const server = new URL(base);
  if (server.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(server.hostname)) {
    throw new Error(currentText('errGoogleHttps'));
  }
  return retryWhileWaking(() => fetch(`${base}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential, remember }),
    credentials: 'include',
    signal,
    redirect: 'error',
  }), { signal, maxAttempts: 4 }).then(json<GoogleSession>).then((session) => {
    setSessionHint(true);
    return session;
  });
}

export async function restoreGoogleSession() {
  if (Platform.OS !== 'web' || !googleApiBase || base !== googleApiBase) return null;
  if (!hasSessionHint()) return null; // never signed in on this browser: no 401 probe
  const server = base;
  // The app is already on screen while this runs, so a sleeping server gets time to wake.
  const res = await retryWhileWaking(() => fetch(`${server}/api/auth/me`, {
    credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(15000),
  }));
  if (!res.ok) {
    if (res.status === 401) {
      setSessionHint(false);
      sessionChanged(); // puts the ended account's projects away
    }
    return null;
  }
  return res.json() as Promise<GoogleSession>;
}

export async function revokeGoogleSession() {
  if (typeof token === 'string' && token.startsWith('mn_')) {
    const response = await fetch(`${base}/api/auth/native/session`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, redirect: 'error',
    });
    if (!response.ok && response.status !== 401) throw new Error(currentText('accountCouldNotSignOutTry'));
    await SecureStore.deleteItemAsync(NATIVE_SESSION_KEY);
    return;
  }
  setSessionHint(false);
  if (token === null || typeof token !== 'object') return;
  const response = await fetch(`${base}/api/auth/session`, {
    method: 'DELETE', credentials: 'include', redirect: 'error', headers: { 'X-Melodify-Session': token.sessionId },
  });
  if (response.status === 401) return; // Another tab already changed this browser's session.
  if (!response.ok) throw new Error(currentText('accountCouldNotSignOutTry'));
}

function requireNativeServer() {
  if (!googleApiBase || base !== googleApiBase || new URL(base).protocol !== 'https:') {
    throw new Error(currentText('errGoogleServer'));
  }
}

export async function verifyNativeGoogleSession(credential: string, remember: boolean): Promise<NativeSession> {
  requireNativeServer();
  const server = base;
  const session = await fetch(`${server}/api/auth/native/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential, remember }), redirect: 'error',
  }).then(json<NativeSession>);
  if (base !== server || !session.token?.startsWith('mn_')) throw new Error(currentText('errSessionChange'));
  if (remember) await SecureStore.setItemAsync(NATIVE_SESSION_KEY, JSON.stringify({ server, token: session.token }));
  else await SecureStore.deleteItemAsync(NATIVE_SESSION_KEY);
  if (base !== server) {
    await SecureStore.deleteItemAsync(NATIVE_SESSION_KEY);
    throw new Error(currentText('errServerChange'));
  }
  return session;
}

export async function restoreNativeGoogleSession(): Promise<NativeSession | null> {
  if (Platform.OS !== 'android' || !googleApiBase || base !== googleApiBase || new URL(base).protocol !== 'https:') return null;
  const saved = await SecureStore.getItemAsync(NATIVE_SESSION_KEY);
  if (!saved) return null;
  let data: { server?: string; token?: string };
  try { data = JSON.parse(saved); } catch { await SecureStore.deleteItemAsync(NATIVE_SESSION_KEY); return null; }
  if (data.server !== base || typeof data.token !== 'string' || !data.token.startsWith('mn_')) return null;
  const res = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${data.token}` }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (res.status === 401) { await SecureStore.deleteItemAsync(NATIVE_SESSION_KEY); return null; }
  if (!res.ok) return null;
  const profile = await res.json() as Omit<NativeSession, 'token'>;
  return { ...profile, token: data.token };
}

export async function checkHealth(
  url = base,
  opts?: { signal?: AbortSignal; onWaking?: (attempt: number) => void },
): Promise<Health> {
  const res = await retryWhileWaking(() => fetch(`${url}/api/health`, { signal: opts?.signal }), {
    signal: opts?.signal,
    onWaking: opts?.onWaking,
    maxAttempts: isLocalServerUrl(url) ? 1 : 6,
  });
  return json<Health>(res);
}

/** A cheap authed call to confirm the token works (lists the user's job history). */
export async function checkLogin(): Promise<void> {
  await authed('/api/jobs').then(json<unknown>);
}

export function choosePhinLai(jobId: number, lai: PhinLai, signal: AbortSignal) {
  return authed(`/api/jobs/${jobId}/phin-lai/${lai}`, { method: 'POST', signal }).then(json<TranscriptionResult>);
}

/** Permanently delete the signed-in user's server account and all cloud/worker data. */
export async function deleteAccount(): Promise<DeleteAccountResult> {
  const res = await authed('/api/account', { method: 'DELETE', redirect: 'error' });
  const result = await json<DeleteAccountResult>(res);
  setSessionHint(false);
  return result;
}

export function isYoutubeImportEnabled(health?: Health | null): boolean {
  if (health?.youtube_import_enabled === true) return true;
  if (health?.youtube_import_enabled === false) return false;
  const envFlag = (process.env.EXPO_PUBLIC_MELODIFY_YOUTUBE_IMPORT_ENABLED ?? process.env.MELODIFY_YOUTUBE_IMPORT_ENABLED ?? '').trim().toLowerCase();
  return envFlag === '1' || envFlag === 'true' || envFlag === 'yes';
}

/** Fetch ad-free audio preview metadata & stream URL for a YouTube link (experimental). */
type YoutubeJobResult = Partial<YoutubePreview> & { duration?: number; stream_url?: string };

function youtubeError(status: number, code: string, msg: string): Error {
  if (code === 'FILE_TOO_LARGE') return new Error(currentText('errTooLarge'));
  if (code === 'INVALID_URL' || code === 'INVALID_YOUTUBE_URL') return new Error(currentText('uploadLinkInvalid'));
  if (code === 'YOUTUBE_IMPORT_DISABLED' || code === 'YTDLP_UNAVAILABLE') return new Error(currentText('uploadThisServerHasNotEnabled'));
  if (code === 'YOUTUBE_TOO_LONG') return new Error(currentText('uploadVideoTooLong'));
  const isBotCheck = code === 'YOUTUBE_BOT_CHECK'
    || /YOUTUBE_BOT_CHECK/i.test(msg)
    || ((status === 422 || status === 503) && /bot.?check|confirm you.?re not a bot|sign in to confirm/i.test(msg));
  return isBotCheck ? new YoutubeBotCheckError(currentText('uploadYoutubeTemporarilyBlockedTheAutomatic'), status)
    : new Error(friendlyError({ status, message: msg }, currentText, currentText('errFetchAudio')));
}

async function youtubeFailure(res: Response): Promise<Error> {
  let msg = '';
  let code = '';
  try {
    const body = (await res.json()) as { detail?: unknown; message?: unknown; code?: unknown; error?: unknown };
    if (typeof body.code === 'string') code = body.code;
    else if (typeof body.error === 'string') code = body.error;
    if (typeof body.detail === 'string') msg = body.detail;
    else if (typeof body.message === 'string') msg = body.message;
  } catch {
    /* not JSON */
  }
  return youtubeError(res.status, code, msg);
}

/** The worker downloads media in the background; poll the job until it is ready or failed. */
async function pollMediaJob(jobId: string, signal?: AbortSignal): Promise<YoutubeJobResult> {
  const path = `/api/media/jobs/${jobId}`;
  const started = Date.now();
  const deadline = started + 5 * 60_000;
  while (Date.now() < deadline) {
    await waitDelay(Date.now() - started < 15_000 ? 1000 : 5000, signal);
    const init: RequestInit = { signal, redirect: 'error' };
    const res = await pollWithRateLimit(() => hasToken()
      ? authed(path, init)
      : fetch(`${base}${path}`, { ...init, credentials: 'include' }), signal, deadline);
    if (!res.ok) throw await youtubeFailure(res);
    const state = (await res.json()) as { status: string; result?: YoutubeJobResult; error?: string; message?: string };
    if (state.status === 'done' && state.result) return state.result;
    if (state.status === 'failed') throw youtubeError(422, state.error ?? '', state.message ?? '');
  }
  throw new Error(currentText('errTimeout'));
}

/** Start a worker media job for url at path, then wait for its result. */
async function runMediaJob(path: string, url: string, signal?: AbortSignal): Promise<YoutubeJobResult> {
  if (!base) throw new Error(currentText('errConnect'));
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
    redirect: 'error',
  };
  const res = hasToken()
    ? await authed(path, init)
    : await fetch(`${base}${path}`, { ...init, credentials: 'include' });
  if (!res.ok) throw await youtubeFailure(res);
  const { job_id: jobId } = (await res.json()) as { job_id: string };
  return pollMediaJob(jobId, signal);
}

const resolveMediaUrl = (audioUrl: string) =>
  /^https?:\/\//i.test(audioUrl) ? audioUrl : `${base}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;

/** Have the worker download a direct audio/video file link; returns a short-lived URL the app can play and upload. */
export async function fetchMediaLink(url: string, signal?: AbortSignal): Promise<{ audio_url: string; title: string }> {
  const data = await runMediaJob('/api/media/fetch', url, signal);
  if (!data.audio_url) throw new Error(currentText('errLinkAudio'));
  return { audio_url: resolveMediaUrl(data.audio_url), title: data.title || 'audio' };
}

export async function previewYoutube(url: string, signal?: AbortSignal): Promise<YoutubePreview> {
  const data = await runMediaJob('/api/youtube/preview', url, signal);

  const audioUrl = data.audio_url ?? data.stream_url ?? '';
  const duration = typeof data.duration_s === 'number' ? data.duration_s : (typeof data.duration === 'number' ? data.duration : 0);
  // duration 0 = the platform did not say; the caller measures the file.
  if (!audioUrl) throw new Error(currentText('errLinkAudio'));
  const resolvedUrl = resolveMediaUrl(audioUrl);
  return {
    url: data.url ?? url,
    video_id: data.video_id,
    title: data.title || 'Audio',
    duration_s: duration,
    audio_url: resolvedUrl,
    mime_type: data.mime_type,
    thumbnail: data.thumbnail,
  };
}

export type SubmitInput = {
  /** file:// or blob: URI of the audio to send */
  uri: string;
  name: string;
  mime: string;
  /** range inside that audio to transcribe, seconds */
  start: number;
  end: number;
  instrument: string;
  lai: string;
  tuning: string;
  capo?: number;
  separation: string;
  storeAudio: boolean;
};

export async function filePart(
  input: Pick<SubmitInput, 'uri' | 'name' | 'mime'>,
  init?: RequestInit,
): Promise<Blob | { uri: string; name: string; type: string }> {
  if (Platform.OS === 'web' || /^(?:blob:|data:|https?:\/\/)/i.test(input.uri)) {
    const response = await fetch(input.uri, init);
    if (!response.ok) throw new Error(currentText('uploadTheFileMayBeDamaged'));
    return response.blob();
  }
  // React Native's FormData streams the file from the URI.
  return { uri: input.uri, name: input.name, type: input.mime };
}

/** Validate the response before using it to poll or update the UI. */
function queueStatus(value: unknown, requireId = false): QueueStatus & { queue_id?: string } {
  if (!value || typeof value !== 'object') throw new Error(currentText('errJobStatus'));
  const status = value as Partial<QueueStatus> & { queue_id?: unknown };
  if (!['queued', 'running', 'done', 'error'].includes(status.status ?? '')
    || typeof status.step !== 'string' || typeof status.step_th !== 'string'
    || (requireId && (typeof status.queue_id !== 'string' || !status.queue_id))) {
    throw new Error(currentText('errJobStatus'));
  }
  return status as QueueStatus & { queue_id?: string };
}

/** Queue a job, then poll until it finishes. Calls onProgress on every status change. */
export async function transcribe(input: SubmitInput, onProgress: (s: QueueStatus) => void, signal?: AbortSignal) {
  const jobToken = token;
  const jobBase = base;
  const submit = () => {
    if (jobToken !== token || jobBase !== base) throw new Error(currentText('errJobChange'));
    return authed('/api/queue/jobs', { method: 'POST', body: fd, signal }, (url, init) => postWithProgress(url, init, (upload) => {
      onProgress({ status: 'queued', step: 'queued', step_th: '', position: null, eta_s: null, upload });
    }));
  };
  const fd = new FormData();
  const part = await filePart(input);
  checkUploadSize(part);
  if (part instanceof Blob) fd.append('file', part, input.name);
  else fd.append('file', part as unknown as Blob);
  const fields: Record<string, string> = {
    submission_id: makeId('submission'),
    filename: input.name,
    display_filename: input.name,
    consent_audio: 'true',
    consent_store_audio: String(input.storeAudio),
    consent_version: CONSENT_VERSION,
    consent_at: new Date().toISOString(),
    start: String(input.start),
    end: String(input.end),
    instrument: input.instrument,
    lai: input.lai,
    tuning: input.tuning,
    capo: String(input.capo ?? 0),
    separation: input.separation,
  };
  Object.entries(fields).forEach(([k, v]) => fd.append(k, v));

  const notifyWaking = () => onProgress({
    status: 'queued',
    step: 'queued',
    step_th: currentText('accountConnectingAndWakingTheServer'),
    position: null,
    eta_s: null,
  });
  const submitMaxAttempts = isLocalServerUrl(jobBase) ? 1 : 5;
  const submitAndPoll = async () => {
    const submitted = queueStatus(
      await retryWhileWaking(submit, {
        signal,
        onWaking: notifyWaking,
        maxAttempts: submitMaxAttempts,
      }).then(json<unknown>),
      true,
    );
    if (submitted.queue_id) onQueueJobStarted?.(submitted.queue_id);
    return pollQueueStatus(submitted.queue_id!, submitted, onProgress, signal, jobToken, jobBase);
  };
  try {
    return await submitAndPoll();
  } catch (err) {
    if (!isJobLost(err)) throw err;
    return submitAndPoll();
  }
}

/** Resume polling an already-submitted queue job until it finishes. */
export async function pollQueueJob(
  queueId: string,
  onProgress: (s: QueueStatus) => void,
  signal?: AbortSignal,
) {
  const jobToken = token;
  const jobBase = base;
  const initial = queueStatus(
    await retryWhileWaking(() => {
      if (jobToken !== token || jobBase !== base) throw new Error(currentText('errJobChange'));
      return authed(`/api/queue/jobs/${encodeURIComponent(queueId)}`, { signal });
    }, {
      signal,
      maxAttempts: isLocalServerUrl(jobBase) ? 1 : POLL_ATTEMPTS, polling: true,
    }).then(pollJson),
  );
  return pollQueueStatus(queueId, initial, onProgress, signal, jobToken, jobBase);
}

async function pollQueueStatus(
  queueId: string,
  initial: QueueStatus,
  onProgress: (s: QueueStatus) => void,
  signal: AbortSignal | undefined,
  jobToken: typeof token,
  jobBase: string,
) {
  const request = (path: string, options: RequestInit) => {
    if (jobToken !== token || jobBase !== base) throw new Error(currentText('errJobChange'));
    return authed(path, options);
  };
  let last: QueueStatus = initial;
  const started = Date.now();
  for (;;) {
    if (jobToken !== token || jobBase !== base) throw new Error(currentText('errJobChange'));
    onProgress(last);
    if (last.status === 'done') {
      if (!last.result) throw new Error(currentText('errNoResult'));
      return last.result;
    }
    if (last.status === 'error') throw new Error(friendlyError({ message: last.error }, currentText, currentText('transcribeFailed')));
    await waitDelay(Date.now() - started < 15_000 ? 1200 : 5000, signal);
    last = queueStatus(
      await pollWithRateLimit(() => retryWhileWaking(() => request(`/api/queue/jobs/${encodeURIComponent(queueId)}`, { signal }), {
        signal,
        maxAttempts: isLocalServerUrl(jobBase) ? 1 : POLL_ATTEMPTS, polling: true,
      }), signal).then(pollJson),
    );
  }
}

function communityFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const activeBase = base;
  const activeToken = token;
  if (!activeBase) throw new Error(currentText('errConnect'));
  const headers = new Headers(init.headers);
  const cookieSession = typeof activeToken === 'object' && activeToken !== null;
  if (cookieSession) headers.set('X-Melodify-Session', activeToken.sessionId);
  else if (typeof activeToken === 'string') headers.set('Authorization', `Bearer ${activeToken}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${activeBase}${path}`, {
    ...init, headers, credentials: cookieSession ? 'include' : 'omit', redirect: 'error',
  }).then((res) => {
    if (res.status === 401 && activeToken && activeToken === token && activeBase === base) {
      token = null;
      sessionChanged();
      onSessionExpired?.();
      throw new Error(currentText('errSignAgain'));
    }
    return res;
  });
}

const communityJson = <T,>(path: string, init?: RequestInit) => communityFetch(path, init).then(json<T>);
const body = (method: string, value: unknown): RequestInit => ({ method, body: JSON.stringify(value) });

export function listCommunityProjects(options: { q?: string; instrument?: 'phin' | 'guitar'; sort?: 'recent' | 'liked' } = {}) {
  const params = new URLSearchParams();
  if (options.q) params.set('q', options.q);
  if (options.instrument) params.set('instrument', options.instrument);
  if (options.sort) params.set('sort', options.sort);
  const query = params.toString();
  return communityJson<CommunitySummary[]>(`/api/community/projects${query ? `?${query}` : ''}`);
}

export function getCommunityProject(id: string) {
  return communityJson<CommunityProject>(`/api/community/projects/${encodeURIComponent(id)}`);
}

export function publishCommunityProject(input: {
  client_project_id: string; title: string; instrument: 'phin' | 'guitar'; display_name: string;
  snapshot: { instrument: 'phin' | 'guitar'; sections: CommunitySection[] };
}) {
  return communityJson<CommunityProject>('/api/community/projects', body('PUT', input));
}

export async function unpublishCommunityProject(id: string) {
  const res = await communityFetch(`/api/community/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) await json<unknown>(res);
}

export function setCommunityLike(id: string, liked: boolean) {
  return communityJson<{ liked: boolean; likes: number }>(
    `/api/community/projects/${encodeURIComponent(id)}/like`, { method: liked ? 'POST' : 'DELETE' },
  );
}

export function setCommunityProfile(display_name: string) {
  return communityJson<{ display_name: string; rank: CommunityRank }>('/api/community/profile', body('PUT', { display_name }));
}

export function getCommunityProfile() {
  return communityJson<CommunityProfile>('/api/community/profile');
}

export function submitCommunitySuggestion(id: string, input: {
  section_id: string; note_id: number;
  proposed: Partial<Pick<Note, 'midi' | 's' | 'tag' | 'dur' | 'guitarTechnique'>>;
  reason: string; display_name?: string;
}) {
  return communityJson<CommunitySuggestion>(
    `/api/community/projects/${encodeURIComponent(id)}/suggestions`, body('POST', input),
  );
}

export function getCommunitySuggestions(id: string) {
  return communityJson<CommunitySuggestion[]>(`/api/community/projects/${encodeURIComponent(id)}/suggestions`);
}

export function reviewCommunitySuggestion(id: string, suggestionId: string, accept: boolean) {
  return communityJson<{ suggestion: CommunitySuggestion; publication: CommunityProject }>(
    `/api/community/projects/${encodeURIComponent(id)}/suggestions/${encodeURIComponent(suggestionId)}/${accept ? 'accept' : 'reject'}`,
    { method: 'POST' },
  );
}

/** True when the error means the server could not be reached at all. */
export function isUnreachable(e: unknown) {
  return e instanceof TypeError || (e instanceof Error && /Network request failed|Failed to fetch|NetworkError/i.test(e.message));
}
