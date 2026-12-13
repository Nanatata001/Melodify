/**
 * Melody Studio v1.3 — Backend Bridge for React Native / Expo Web
 *
 * Bridges v1.3 StudioProject / CompositionItem[] with the existing FastAPI worker (`app/src/lib/api.ts`):
 * - D1 / Cookie session support (POST/DELETE /api/auth/session with credentials: 'include')
 * - Auto dev-login on localhost / private-network servers when /api/health reports dev_login: true
 * - Queue job submission (strictly backend-supported instruments: 'phin' | 'guitar' & valid tuning keys)
 * - Demucs separated stem URLs for multi-layer Studio loading
 * - Share snapshot schema with `instrument`, `lai`, `tuning`, `bpm`, `edited_events`
 * - FastAPI `CorrectionIn` serverPayload (`raw_events`, `edited_events`, `edit_ops`, `meta`)
 * - Offline queue with `onJobComplete` callback
 */
import { Platform } from 'react-native';

import {
  checkHealth,
  CONSENT_VERSION,
  DEV_LOGIN_TOKEN,
  getApiBase,
  hasToken,
  isLocalServerUrl,
  restoreGoogleSession,
  revokeGoogleSession,
  setToken,
  setWebSession,
  verifyGoogleSession,
  type Health,
  type PitchContourEvent,
  type QueueStatus,
} from '@/lib/api';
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

export interface OfflineQueuedJob {
  id: string;
  req: TranscribeClipRequest;
  queuedAt: number;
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

const offlineQueue: OfflineQueuedJob[] = [];

export function getOfflineQueue(): OfflineQueuedJob[] {
  return [...offlineQueue];
}

export function enqueueOfflineJob(req: TranscribeClipRequest): OfflineQueuedJob {
  const entry: OfflineQueuedJob = {
    id: `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    req,
    queuedAt: Date.now(),
  };
  offlineQueue.push(entry);
  return entry;
}

let usingLocalDevToken = false;
let cachedWebSessionId: string | null = null;

/** Build auth headers for direct fetch calls without hardcoding Bearer dev-login. */
export function getV13AuthHeaders(): Record<string, string> {
  if (usingLocalDevToken) {
    return { Authorization: `Bearer ${DEV_LOGIN_TOKEN}` };
  }
  if (cachedWebSessionId) {
    return { 'X-Melodify-Session': cachedWebSessionId };
  }
  return {};
}

/** Auto-authenticate with local dev-login when talking to a local dev server. */
export async function ensureLocalDevAuth(): Promise<{ health: Health | null; authed: boolean }> {
  const base = getApiBase();
  if (!base) return { health: null, authed: false };
  try {
    const health = await checkHealth(base);
    if (!hasToken() && health.dev_login && isLocalServerUrl(base)) {
      setToken(DEV_LOGIN_TOKEN);
      usingLocalDevToken = true;
    } else if (!health.dev_login || !isLocalServerUrl(base)) {
      usingLocalDevToken = false;
    }
    if (hasToken() && !usingLocalDevToken && !cachedWebSessionId && Platform.OS === 'web') {
      const session = await restoreGoogleSession().catch(() => null);
      if (session?.session_id) {
        cachedWebSessionId = session.session_id;
      }
    }
    return { health, authed: hasToken() };
  } catch {
    return { health: null, authed: hasToken() };
  }
}

export async function signInWithGoogleCredential(
  credential: string,
  remember: boolean,
  signal: AbortSignal,
) {
  const session = await verifyGoogleSession(credential, remember, signal);
  usingLocalDevToken = false;
  cachedWebSessionId = session.session_id;
  setWebSession(session.session_id);
  return session;
}

export async function signOutV13Backend(): Promise<void> {
  await revokeGoogleSession();
  usingLocalDevToken = false;
  cachedWebSessionId = null;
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
      start_ms: startMs,
      end_ms: Math.max(startMs + 40, endMs),
      midi_pitch: Math.round(item.midi),
      confidence: 1,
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

/** Convert backend PitchContourEvent[] into v1.3 CompositionItem[]. */
export function pitchEventsToCompositionItems(
  events: PitchContourEvent[],
  bpm = 112,
): CompositionItem[] {
  const msPerBeat = bpm > 0 ? 60000 / bpm : 500;
  return events.map((ev, idx) => {
    const durBeats = Math.max(0.25, Math.round(((ev.end_ms - ev.start_ms) / msPerBeat) * 4) / 4);
    return {
      id: `ai_${idx}_${Math.round(ev.start_ms)}`,
      type: 'note',
      midi: Math.round(ev.midi_pitch),
      dur: durBeats,
      tag: ev.legato_marker ?? null,
      tremolo: Boolean(ev.tremolo),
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

/** Submit clip to FastAPI /api/queue/jobs and poll until done. */
export async function transcribeClipOnBackend(
  req: TranscribeClipRequest,
  onProgress?: (status: QueueStatus) => void,
  signal?: AbortSignal,
): Promise<TranscribeClipResult> {
  validateTranscribeRequest(req);
  const base = getApiBase();
  if (!base) throw new Error('ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ถอดเสียง');
  await ensureLocalDevAuth();
  if (!hasToken()) throw new Error('กรุณาเข้าสู่ระบบที่หน้าบัญชีก่อนส่งเสียง');

  const form = new FormData();
  form.append('instrument', req.instrument);
  if (req.lai && req.lai !== 'auto') form.append('lai', req.lai);
  if (req.tuning) form.append('tuning', req.tuning);
  if (req.separation) form.append('separation', req.separation);
  form.append('consent_audio', 'true');
  form.append('consent_store_audio', req.consentStoreAudio ? 'true' : 'false');
  form.append('consent_version', CONSENT_VERSION);
  form.append('consent_at', new Date().toISOString());
  if (req.startSec !== undefined) form.append('start', String(req.startSec));
  if (req.endSec !== undefined) form.append('end', String(req.endSec));

  const fileRes = await fetch(req.uri);
  const blob = await fileRes.blob();
  form.append('file', blob, req.fileName || 'clip.wav');

  const authHeaders = getV13AuthHeaders();
  const submitRes = await fetch(`${base}/api/queue/jobs`, {
    method: 'POST',
    body: form,
    credentials: 'include',
    headers: authHeaders,
    signal,
  });
  if (!submitRes.ok) {
    throw new Error(`ส่งงานถอดเสียงไม่สำเร็จ (${submitRes.status})`);
  }
  const { queue_id: queueId } = (await submitRes.json()) as { queue_id: string };

  for (;;) {
    if (signal?.aborted) throw new Error('ยกเลิกการถอดเสียงแล้ว');
    const pollRes = await fetch(`${base}/api/queue/jobs/${queueId}`, {
      credentials: 'include',
      headers: getV13AuthHeaders(),
      signal,
    });
    if (!pollRes.ok) throw new Error(`ตรวจสถานะคิวไม่สำเร็จ (${pollRes.status})`);
    const status = (await pollRes.json()) as QueueStatus;
    onProgress?.(status);

    if (status.status === 'error') {
      throw new Error(status.error || 'ถอดโน้ตไม่สำเร็จ');
    }
    if (status.status === 'done' && status.result) {
      const { job_id: jobId, sha, result } = status.result;
      const bpm = Math.round(result.estimated_bpm || 112);
      const items = pitchEventsToCompositionItems(result.events, bpm);
      const sepUrl = req.consentStoreAudio ? `${base}/api/jobs/${jobId}/separated-audio` : null;
      const srcUrl = req.consentStoreAudio && sha ? `${base}/api/audio/${sha}` : null;
      return { jobId, bpm, items, separatedAudioUrl: sepUrl, sourceAudioUrl: srcUrl };
    }
    await new Promise((r) => setTimeout(r, 900));
  }
}

/** Flush queued offline jobs when connectivity returns, forwarding results via onJobComplete. */
export async function flushOfflineJobs(
  onJobComplete?: (res: TranscribeClipResult, job: OfflineQueuedJob) => void,
): Promise<number> {
  let completed = 0;
  while (offlineQueue.length > 0) {
    const next = offlineQueue[0];
    try {
      const res = await transcribeClipOnBackend(next.req);
      offlineQueue.shift();
      completed++;
      onJobComplete?.(res, next);
    } catch {
      break;
    }
  }
  return completed;
}

/** Create a Demucs separated stem StudioLayer ready to append to a project. */
export function buildDemucsStemLayer(
  name: string,
  uri: string,
  durationSec: number,
  colorIndex = 1,
  instrument: StudioInstrument = 'phin',
): StudioLayer {
  return {
    id: `stem_${Date.now().toString(36)}_${colorIndex}`,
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
        id: `clip_stem_${Date.now().toString(36)}`,
        name,
        startSec: 0,
        duration: Math.max(1, durationSec),
        trimStart: 0,
        gain: 1,
        stretchRate: 1,
        fadeIn: false,
        fadeOut: false,
        mediaId: `stem_${colorIndex}`,
        uri,
        peaks: [],
        synthNotes: null,
      },
    ],
  };
}
