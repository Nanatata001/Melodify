/**
 * Melody Studio v1.3 — Backend Bridge for React Native / Expo Web
 *
 * Bridges v1.3 StudioProject / CompositionItem[] with the existing FastAPI worker (`app/src/lib/api.ts`):
 * - D1 / Cookie session support (POST/DELETE /api/auth/session with credentials: 'include')
 * - Real Google Sign-In sessions only, also on localhost (no mock dev-login account)
 * - Queue job submission (strictly backend-supported instruments: 'phin' | 'guitar' & valid tuning keys)
 * - Demucs separated stem URLs for multi-layer Studio loading
 * - Share snapshot schema with `instrument`, `lai`, `tuning`, `bpm`, `edited_events`
 * - FastAPI `CorrectionIn` serverPayload (`raw_events`, `edited_events`, `edit_ops`, `meta`)
 * - Offline queue with `onJobComplete` callback
 */
import { isJobLost, jobLost } from '@/lib/v13/friendly-error';
import { makeId } from '@/lib/id';
import {
  CONSENT_VERSION,
  cloudStorageRequest,
  filePart,
  getApiBase,
  getAuthHeaders,
  getConfiguredApiBase,
  checkUploadSize,
  getSessionGeneration,
  hasToken,
  isLocalServerUrl,
  POLL_ATTEMPTS,
  postWithProgress,
  projectApiRequest,
  retryWhileWaking,
  revokeGoogleSession,
  setToken,
  setWebSession,
  verifyGoogleSession,
  waitDelay,
  type Health,
  type PitchContourEvent,
  type QueueStatus,
} from '@/lib/api';
import { currentText } from '@/lib/v13/i18n';
import { SharedLinkError } from '@/lib/share-api';
import { getV13State } from '@/state/v13-store';
import { V13_LAYER_COLORS } from '@/theme/v13-tokens';
import type {
  BackendInstrument,
  BackendTuningKey,
  CompositionItem,
  StudioInstrument,
  StudioLayer,
  StudioProject,
} from '@/types/v13';

export interface TranscribeClipRequest {
  uri: string;
  fileName: string;
  mimeType?: string;
  instrument: BackendInstrument;
  lai?: 'auto' | 'yai' | 'noi';
  tuning?: BackendTuningKey;
  capo?: number;
  separation?: 'auto' | 'none' | 'htdemucs_6s:guitar+other';
  consentAudio: boolean;
  consentStoreAudio?: boolean;
  useLocalOnnx?: boolean;
  startSec?: number;
  endSec?: number;
}

export interface TranscribeClipResult {
  jobId: number;
  bpm: number;
  items: CompositionItem[];
  separatedAudioUrl: string | null;
  sourceAudioUrl: string | null;
}

export interface ShareSnapshotPayload {
  instrument: BackendInstrument;
  lai: string;
  tuning: string;
  bpm: number;
  edited_events: PitchContourEvent[];
  studio: StudioProject;
}

export interface CorrectionBundleResult {
  bundle: {
    projectId: string;
    title: string;
    exportedAt: string;
    events: PitchContourEvent[];
  };
  serverPayload: {
    raw_events: PitchContourEvent[];
    edited_events: PitchContourEvent[];
    edit_ops: { op: string; index: number; detail?: string }[];
    meta: { instrument: string; bpm: number; tuning?: string; source: string };
  };
}

/** Auth headers for direct fetch calls: the signed-in Google session, never a mock token. */
export function getV13AuthHeaders(): Record<string, string> {
  return getAuthHeaders();
}

/** Why Google Sign-In cannot work against the current server, or null when it can. */
export interface SignInReadiness {
  ok: boolean;
  /** Localized explanation shown on the sign-in / account screens. */
  problems: string[];
}

const GOOGLE_CLIENT_ID = (process.env.EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID ?? '').trim();

/**
 * Check what a local or remote run needs for real Google Sign-In: the app's client ID, the worker's
 * MELODIFY_GOOGLE_CLIENT_ID (`auth_configured`), the configured API base, and the dev-login flag that
 * the app no longer uses.
 */
export function describeSignInReadiness(health: Health | null, opts: { clientId?: string; base?: string; origin?: string } = {}, t = currentText): SignInReadiness {
  const clientId = opts.clientId ?? GOOGLE_CLIENT_ID;
  const base = opts.base ?? getApiBase();
  const problems: string[] = [];
  if (!clientId) {
    problems.push(`${t('accountGoogleSignInIsNotDetail')} (EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID)`);
  }
  if (base && getConfiguredApiBase() && base !== getConfiguredApiBase()) {
    problems.push(`${t('errGoogleServer')} (${getConfiguredApiBase()})`);
  }
  if (health && health.auth_configured === false) {
    problems.push(t('accountGoogleSignInIsUnavailable'));
  }
  const ok = problems.length === 0;
  if (health?.dev_login) {
    problems.push(t('accountGoogleSignInIsRequired'));
  }
  if (base && isLocalServerUrl(base)) {
    const origin = opts.origin ?? 'http://localhost:8081';
    problems.push(t('accountGoogleOriginMismatch', { v1: origin }));
  }
  return { ok, problems };
}

export async function signInWithGoogleCredential(
  credential: string,
  remember: boolean,
  signal: AbortSignal,
) {
  const session = await verifyGoogleSession(credential, remember, signal);
  setWebSession(session.session_id);
  return session;
}

export async function signOutV13Backend(): Promise<void> {
  await revokeGoogleSession();
  setToken(null);
}

/** Convert v1.3 CompositionItem[] to PitchContourEvent[] for Share snapshots & Corrections. */
export function compositionItemsToPitchEvents(
  items: CompositionItem[],
  bpm = 112,
): PitchContourEvent[] {
  const msPerBeat = bpm > 0 ? 60000 / bpm : 500;
  let cursorMs = 0;
  const out: PitchContourEvent[] = [];

  for (const item of items) {
    if (item.type === 'chord') continue; // Chords float above notes; never advance cursor
    const durMs = Math.max(40, Math.round((item.dur || 1) * msPerBeat));
    if (item.type === 'rest') {
      cursorMs += durMs;
      continue;
    }
    const startMs = item.startMs ?? cursorMs;
    const endMs = item.endMs ?? startMs + durMs;
    out.push({
      part: item.part,
      voice_role: item.voiceRole,
      legato_group_id: item.legatoGroupId,
      legato_cluster: item.legatoCluster,
      start_ms: startMs,
      end_ms: Math.max(startMs + 40, endMs),
      midi_pitch: Math.round(item.midi),
      confidence: item.unsure === 'pitch' ? 0.5 : 1,
      legato_marker: item.tag ?? null,
      legato_confidence: item.tag ? 1 : null,
      legato_source: item.tag ? 'user' : null,
      tremolo: item.tremolo ?? null,
      tremolo_source: item.tremolo ? 'user' : null,
    });
    cursorMs = endMs;
  }
  return out;
}

const UNSURE_CONFIDENCE = 0.6;

/** Convert backend PitchContourEvent[] into v1.3 CompositionItem[]. */
export function pitchEventsToCompositionItems(
  events: PitchContourEvent[],
  bpm = 112,
): CompositionItem[] {
  const msPerBeat = bpm > 0 ? 60000 / bpm : 500;
  return events.map((ev, idx) => {
    const durBeats = Math.max(0.25, Math.round(((ev.end_ms - ev.start_ms) / msPerBeat) * 4) / 4);
    const unsure = ev.confidence < UNSURE_CONFIDENCE
      ? 'pitch'
      : ev.legato_marker && ev.legato_confidence != null && ev.legato_confidence < UNSURE_CONFIDENCE
        ? 'technique'
        : ev.tremolo && ev.tremolo_confidence != null && ev.tremolo_confidence < UNSURE_CONFIDENCE
          ? 'tremolo'
          : undefined;
    return {
      id: `ai_${idx}_${Math.round(ev.start_ms)}`,
      type: 'note',
      midi: Math.round(ev.midi_pitch),
      dur: durBeats,
      part: ev.part,
      voiceRole: ev.voice_role,
      legatoGroupId: ev.legato_group_id,
      legatoCluster: ev.legato_cluster,
      tag: ev.legato_marker ?? null,
      tremolo: Boolean(ev.tremolo),
      ...(unsure ? { unsure } : {}),
      startMs: ev.start_ms,
      endMs: ev.end_ms,
    };
  });
}

/** Build a Share Snapshot payload compatible with both v1.3 Studio and share-view.ts. */
export function buildShareSnapshot(project: StudioProject): ShareSnapshotPayload {
  const inst: BackendInstrument = project.instrument === 'guitar' ? 'guitar' : 'phin';
  return {
    instrument: inst,
    lai: project.lai ?? (inst === 'phin' ? 'yai' : 'standard'),
    tuning: project.tuning ?? (inst === 'phin' ? 'yai' : 'standard'),
    bpm: project.bpm || 112,
    edited_events: compositionItemsToPitchEvents(project.compositionItems, project.bpm || 112),
    studio: project,
  };
}

export type V13ShareExpiry = 7 | 30 | null;

export interface V13ShareLink {
  id: string;
  expires_at: number | null;
  token?: string;
}

async function projectResponse<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`Project API (${res.status})`);
  return res.json() as Promise<T>;
}

export async function createV13Share(projectId: string, expiry: V13ShareExpiry = 7) {
  const project = getV13State().projects.find(({ id }) => id === projectId);
  if (!project) throw new Error('Project not found');
  const session = getSessionGeneration();
  // Resolve storage at call time because it uses the project API in this module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { syncV13ProjectForShare } = require('@/lib/v13/storage') as typeof import('@/lib/v13/storage');
  const id = await syncV13ProjectForShare(project.id);
  if (!id || session !== getSessionGeneration()) throw new Error('Project API (404)');
  return projectApiRequest(`/api/projects/${encodeURIComponent(id)}/shares`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expires_in_seconds: expiry === null ? null : expiry * 86_400 }),
  }).then(projectResponse<V13ShareLink & { token: string }>);
}

export function listV13Shares(projectId: string) {
  return projectApiRequest(`/api/projects/${encodeURIComponent(projectId)}/shares`)
    .then(projectResponse<(V13ShareLink & { created_at: string })[]>);
}

export type V13SharedScore = Pick<StudioProject, 'title' | 'compositionItems'> &
  Partial<Pick<StudioProject, 'instrument' | 'bpm' | 'tuning' | 'strings' | 'musicalKey' | 'capo'>>;

export async function getV13SharedScore(token: string): Promise<V13SharedScore> {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) throw new SharedLinkError('Project API (404)', 404);
  const res = await fetch(`${getApiBase()}/api/share/${encodeURIComponent(token)}`, {
    credentials: 'omit', redirect: 'error',
  });
  if (!res.ok) throw new SharedLinkError(`Project API (${res.status})`, res.status);
  const doc = await res.json() as { version?: string; snapshot?: V13SharedScore };
  if (doc.version !== 'v13' || !doc.snapshot || !Array.isArray(doc.snapshot.compositionItems)) {
    throw new SharedLinkError('Project API (404)', 404);
  }
  return doc.snapshot;
}

export async function revokeV13Share(shareId: string): Promise<void> {
  const res = await projectApiRequest(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`Project API (${res.status})`);
}

export interface V13CloudProject {
  id: string | null;
  revision: string;
  snapshot: StudioProject | V13DeletedProject;
}

export type V13DeletedProject = { id: string; updatedAt: number; deleted: true };
export type V13CloudWrite =
  | { saved: V13CloudProject }
  | { conflict: V13CloudProject | null };

export function getV13SyncOwner() {
  return cloudStorageRequest('/api/auth/storage-identity').then(projectResponse<{ owner: string }>);
}

export function listV13CloudProjects() {
  return projectApiRequest('/api/projects/v13').then(projectResponse<V13CloudProject[]>);
}

export async function pushV13CloudProject(snapshot: V13CloudProject['snapshot'], baseRevision: string | null): Promise<V13CloudWrite> {
  const base = getApiBase();
  const cloudUri = (uri?: string | null) => uri?.startsWith(`${base}/api/`) ? uri : undefined;
  const payload = !('layers' in snapshot) ? snapshot : {
    ...snapshot,
    sourceAudioUri: cloudUri(snapshot.sourceAudioUri),
    separatedAudioUri: cloudUri(snapshot.separatedAudioUri),
    refVideo: snapshot.refVideo?.type === 'local'
      ? { ...snapshot.refVideo, uri: cloudUri(snapshot.refVideo.uri) } : snapshot.refVideo,
    layers: snapshot.layers.map((layer) => {
      const clips = layer.clips.map((clip) => ({ ...clip, uri: cloudUri(clip.uri) }));
      return { ...layer, clips, missingMedia: clips.some((clip) => Boolean(clip.mediaId && !clip.uri && !clip.synthNotes)) };
    }),
  };
  const response = await projectApiRequest(`/api/projects/v13/${encodeURIComponent(snapshot.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, baseRevision }),
  });
  if (response.status === 409) {
    const { current, unchanged } = await response.json() as { current: V13CloudProject | null; unchanged: boolean };
    return unchanged && current ? { saved: current } : { conflict: current };
  }
  return { saved: await projectResponse<V13CloudProject>(response) };
}

/** Build both downloadable JSON bundle and FastAPI CorrectionIn serverPayload (avoids 422). */
export function buildTeamCorrectionPayload(
  project: StudioProject,
  rawEvents: PitchContourEvent[],
  editOps: { op: string; index: number; detail?: string }[] = [],
): CorrectionBundleResult {
  const editedEvents = compositionItemsToPitchEvents(project.compositionItems, project.bpm || 112);
  return {
    bundle: {
      projectId: project.id,
      title: project.title,
      exportedAt: new Date().toISOString(),
      events: editedEvents,
    },
    serverPayload: {
      raw_events: rawEvents,
      edited_events: editedEvents,
      edit_ops: editOps,
      meta: {
        instrument: project.instrument,
        bpm: project.bpm || 112,
        tuning: project.tuning,
        source: 'melodify-rn-v13',
      },
    },
  };
}

/** Validate request before uploading (ONNX bypasses server upload consent). */
export function validateTranscribeRequest(req: TranscribeClipRequest): void {
  if (req.useLocalOnnx) return;
  if (!req.consentAudio) {
    throw new Error('กรุณายืนยันการยินยอมส่งเสียงเพื่อถอดโน้ตก่อนดำเนินการ');
  }
  if (req.instrument !== 'phin' && req.instrument !== 'guitar') {
    throw new Error('เซิร์ฟเวอร์รองรับเฉพาะพิณ (phin) และกีตาร์ (guitar)');
  }
}

/** Transcribe a clip; a job the server forgot mid-way is submitted again, once. */
export async function transcribeClipOnBackend(
  ...args: Parameters<typeof submitClipJob>
): Promise<TranscribeClipResult> {
  try {
    return await submitClipJob(...args);
  } catch (err) {
    if (!isJobLost(err)) throw err;
    return submitClipJob(...args);
  }
}

/** Submit clip to FastAPI /api/queue/jobs and poll until done. */
export async function submitClipJob(
  req: TranscribeClipRequest,
  onProgress?: (status: QueueStatus) => void,
  signal?: AbortSignal,
  onQueued?: (cancel: () => Promise<void>, queueId: string) => void,
): Promise<TranscribeClipResult> {
  validateTranscribeRequest(req);
  const base = getApiBase();
  const session = getSessionGeneration();
  if (!base) throw new Error('ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ถอดเสียง');
  if (!hasToken()) throw new Error('กรุณาเข้าสู่ระบบด้วย Google ที่หน้าบัญชีก่อนส่งเสียง');

  const form = new FormData();
  form.append('submission_id', makeId('submission'));
  form.append('instrument', req.instrument);
  if (req.lai && req.lai !== 'auto') form.append('lai', req.lai);
  if (req.tuning) form.append('tuning', req.tuning);
  if (req.capo) form.append('capo', String(req.capo));
  if (req.separation) form.append('separation', req.separation);
  form.append('consent_audio', 'true');
  form.append('consent_store_audio', req.consentStoreAudio ? 'true' : 'false');
  form.append('consent_version', CONSENT_VERSION);
  form.append('consent_at', new Date().toISOString());
  if (req.startSec !== undefined) form.append('start', String(req.startSec));
  if (req.endSec !== undefined) form.append('end', String(req.endSec));

  const authHeaders = getV13AuthHeaders();
  const name = req.fileName || 'clip.wav';
  const authenticatedMedia = req.uri.startsWith(`${base}/api/`);
  const part = await filePart({ uri: req.uri, name, mime: req.mimeType ?? 'application/octet-stream' }, {
    signal,
    ...(authenticatedMedia ? { headers: authHeaders, credentials: 'include', redirect: 'error' } : {}),
  });
  if (part instanceof Blob) form.append('file', part, name);
  else form.append('file', part as unknown as Blob);
  checkUploadSize(part);
  if (session !== getSessionGeneration()) throw new Error('Transcription session changed');
  const submitRes = await retryWhileWaking(() => {
    if (session !== getSessionGeneration()) throw new Error('Transcription session changed');
    return postWithProgress(`${base}/api/queue/jobs`, {
      method: 'POST', body: form, credentials: 'include', headers: authHeaders, signal,
    }, (upload) => onProgress?.({ status: 'queued', step: 'queued', step_th: '', position: null, eta_s: null, upload }));
  }, { signal, maxAttempts: isLocalServerUrl(base) ? 1 : 5 });
  if (!submitRes.ok) {
    throw new Error(`ส่งงานถอดเสียงไม่สำเร็จ (${submitRes.status})`);
  }
  const submitted = (await submitRes.json()) as Partial<QueueStatus> & { queue_id?: string };
  if (!submitted.queue_id) throw new Error('Missing transcription queue ID');
  if (submitted.status) onProgress?.(submitted as QueueStatus);
  return pollTranscription(submitted.queue_id, !!req.consentStoreAudio, onProgress, signal, onQueued, session);
}

/** Poll a submitted job until done; also resumes a job after an app reload. */
export async function pollTranscription(
  queueId: string,
  consentStoreAudio: boolean,
  onProgress?: (status: QueueStatus) => void,
  signal?: AbortSignal,
  onQueued?: (cancel: () => Promise<void>, queueId: string) => void,
  session = getSessionGeneration(),
): Promise<TranscribeClipResult> {
  const base = getApiBase();
  if (!base) throw new Error('ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ถอดเสียง');
  const authHeaders = getV13AuthHeaders();
  const queueUrl = `${base}/api/queue/jobs/${encodeURIComponent(queueId)}`;
  const request = (method: 'GET' | 'DELETE') => {
    if (session !== getSessionGeneration()) throw new Error('Transcription session changed');
    return fetch(queueUrl, { method, credentials: 'include', headers: authHeaders, signal });
  };
  onQueued?.(async () => {
    const res = await request('DELETE');
    if (!res.ok) throw new Error(`Transcription cancellation (${res.status})`);
  }, queueId);

  // Poll every 0.9–2 s so a finished job shows at once, every 5 s after two minutes, and give up after 30 min so a stuck job cannot poll forever.
  let wait = 900;
  const started = Date.now();
  const deadline = started + 30 * 60_000;
  for (;;) {
    if (signal?.aborted) throw new Error('ยกเลิกการถอดเสียงแล้ว');
    if (Date.now() > deadline) throw Object.assign(new Error('Transcription timed out'), { name: 'TimeoutError' });
    const pollRes = await retryWhileWaking(() => request('GET'), { signal, maxAttempts: isLocalServerUrl(base) ? 1 : POLL_ATTEMPTS });
    if (pollRes.status === 404) throw jobLost('ตรวจสถานะคิวไม่สำเร็จ (404)');
    if (!pollRes.ok) throw new Error(`ตรวจสถานะคิวไม่สำเร็จ (${pollRes.status})`);
    const status = (await pollRes.json()) as QueueStatus;
    if (session !== getSessionGeneration()) throw new Error('Transcription session changed');
    onProgress?.(status);

    if (status.status === 'error') {
      if (status.step === 'cancelled') {
        const cancelled = new Error('Transcription cancelled');
        cancelled.name = 'AbortError';
        throw cancelled;
      }
      throw new Error(status.error || 'ถอดโน้ตไม่สำเร็จ');
    }
    if (status.status === 'done' && status.result) {
      const { job_id: jobId, sha, result } = status.result;
      const bpm = Math.round(result.estimated_bpm || 112);
      const items = pitchEventsToCompositionItems(result.events, bpm);
      const sepUrl = consentStoreAudio ? `${base}/api/jobs/${jobId}/separated-audio` : null;
      const srcUrl = consentStoreAudio && sha ? `${base}/api/audio/${sha}` : null;
      return { jobId, bpm, items, separatedAudioUrl: sepUrl, sourceAudioUrl: srcUrl };
    }
    await waitDelay(wait, signal);
    wait = Math.min(wait * 1.5, Date.now() - started < 120_000 ? 2000 : 5000);
  }
}

/** Create a Demucs separated stem StudioLayer ready to append to a project. */
export function buildDemucsStemLayer(
  name: string,
  uri: string,
  durationSec: number,
  colorIndex = 1,
  instrument: StudioInstrument = 'phin',
): StudioLayer {
  // Unique per call: two stems built in the same millisecond, or in other projects, must not share media.
  const id = `stem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name,
    color: V13_LAYER_COLORS[colorIndex % V13_LAYER_COLORS.length],
    instrument,
    volume: 1,
    muted: false,
    solo: false,
    channelMode: 'stereo',
    waveMode: 'wave',
    missingMedia: false,
    clips: [
      {
        id: `clip_${id}`,
        name,
        startSec: 0,
        duration: Math.max(1, durationSec),
        trimStart: 0,
        gain: 1,
        stretchRate: 1,
        fadeIn: false,
        fadeOut: false,
        mediaId: id,
        uri,
        peaks: [],
        synthNotes: null,
      },
    ],
  };
}
