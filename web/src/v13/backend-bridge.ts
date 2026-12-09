/** v1.3 backend bridge.
 *
 * The v1.3 UI is a static markup port. This module is the single seam between
 * that UI and the Melodify backend: Google sign-in, authenticated queue
 * submission, YouTube import, cloud projects, share links and team correction
 * bundles. It only uses the public helpers that already exist in `src/api.ts`,
 * `src/auth.ts`, `src/projects-api.ts`, `src/offline-queue.ts`,
 * `src/segmentwav.ts` and `src/ondevice/client.ts`; nothing here reaches into
 * module internals.
 */

import {
  authorizedFetch,
  checkHealth,
  endWebSession,
  hasIdToken,
  isServerUnavailableError,
  loadRuntimeConfig,
  publicFetch,
  setIdToken,
  startWebSession,
  transcribe,
  type QueueStatus,
  type RuntimeConfig,
  type TranscribeResponse,
} from "../api";
import { renderGoogleSignIn, signOutGoogle, type GoogleProfile } from "../auth";
import { makeCorrectionBundle, type CorrectionBundleInput } from "../correction-export";
import type { EditOp } from "../editor";
import type { PitchContourEvent, TranscriptionResult } from "../events";
import { offlineQueue, type PendingJob } from "../offline-queue";
import { createProjectsApi, type Project, type ProjectShare } from "../projects-api";
import { transcribeOnDevice } from "../ondevice/client";
import { selectedSegmentWav } from "../segmentwav";
import type { StudioProject } from "./types";
import { abortableDelay } from "../abortable-delay";

/** Must change whenever the consent copy or policy meaning changes. */
export const CONSENT_VERSION = "melodify-pilot-2026-11-26-v1";

export interface BackendAuthState {
  signedIn: boolean;
  email?: string;
  name?: string;
  picture?: string;
  /** True when `/api/health` answered. */
  healthy?: boolean;
}

export type BackendHealth = Awaited<ReturnType<typeof checkHealth>>;

export interface BackendInitResult {
  runtime: RuntimeConfig;
  auth: BackendAuthState;
  health: BackendHealth | null;
}

export interface TranscriptionJobOptions {
  signal?: AbortSignal;
  buffer: AudioBuffer;
  filename: string;
  start: number;
  end: number;
  instrument: string;
  lai?: string;
  tuning?: string;
  separation?: string;
  consentAudio: boolean;
  consentStoreAudio: boolean;
  /** Run the ONNX pipeline in the browser instead of uploading audio. */
  useLocalOnnx?: boolean;
  onStatus?: (status: QueueStatus) => void;
  onLocalStep?: (label: string) => void;
}

export interface TranscriptionJobResult {
  result: TranscriptionResult;
  jobId: number | null;
  sha?: string;
  /** Present when the backend kept a separated stem for this job. */
  separatedAudio?: Blob | null;
  /** True when the upload could not reach the server and was queued locally. */
  offline?: boolean;
  pendingId?: string;
  onDevice?: boolean;
}

export interface YoutubePreview {
  title: string;
  duration_sec: number | null;
  thumbnail_url: string | null;
  audio_url: string | null;
}

export interface YoutubeImportOptions {
  signal?: AbortSignal;
  start: number;
  end?: number;
  instrument?: string;
  lai?: string;
  tuning?: string;
  capo?: number;
  separation?: string;
  displayFilename?: string;
  consentAudio: boolean;
  consentStoreAudio: boolean;
  onStatus?: (status: QueueStatus) => void;
}

export interface YoutubeImportResult {
  result: TranscriptionResult;
  jobId: number | null;
  sha?: string;
  preview: YoutubePreview;
  separatedAudio?: Blob | null;
}

export interface CloudShareResult {
  share: ProjectShare;
  url: string;
}

export interface TeamCorrectionOptions {
  clip: File;
  jobId: number | null;
  audioSha: string | null;
  sourceFilename: string;
  rawResult: TranscriptionResult;
  editedEvents: PitchContourEvent[];
  editOps: EditOp[];
  meta: Record<string, unknown>;
}

export interface TeamCorrectionServerPayload {
  raw_events: PitchContourEvent[];
  edited_events: PitchContourEvent[];
  edit_ops: EditOp[];
  meta: Record<string, unknown>;
}

export interface TeamCorrectionResult {
  filename: string;
  bundle: Awaited<ReturnType<typeof makeCorrectionBundle>>;
  blob: Blob;
  /** Body for `POST /api/jobs/{id}/corrections` (FastAPI `CorrectionIn`). */
  serverPayload: TeamCorrectionServerPayload;
}

const projectsApi = createProjectsApi(authorizedFetch);

const POLL_INTERVAL_MS = 1200;
const POLL_LIMIT = 60 * 60; // ~1 hour at the default interval

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `${response.status}`;
    try {
      const body = (await response.json()) as { detail?: unknown; message?: unknown; error?: unknown };
      const candidate = body.detail ?? body.message ?? body.error;
      if (typeof candidate === "string") message = candidate;
    } catch {
      /* Non-JSON error body. */
    }
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return authorizedFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).then(readJson<T>);
}

/** Read the current Google/cookie session, independent of a bearer token. */
export async function refreshMe(): Promise<BackendAuthState> {
  try {
    const response = hasIdToken()
      ? await authorizedFetch("/api/auth/me")
      : await publicFetch("/api/auth/me", { credentials: "include" });
    if (!response.ok) return { signedIn: false };
    const body = (await response.json()) as { email?: string; name?: string; picture?: string };
    if (!body.email) return { signedIn: false };
    return {
      signedIn: true,
      email: body.email,
      name: body.name,
      picture: body.picture,
    };
  } catch {
    return { signedIn: false };
  }
}

function notify(onAuthChange: ((state: BackendAuthState) => void) | undefined, state: BackendAuthState) {
  try {
    onAuthChange?.(state);
  } catch {
    /* The UI callback must never break the auth flow. */
  }
}

/**
 * Load runtime config, mount Google sign-in, resolve the current session and
 * probe `/api/health`. Safe to call more than once; each call re-reads config.
 */
export async function initBackend(
  onAuthChange?: (state: BackendAuthState) => void,
): Promise<BackendInitResult> {
  const runtime = await loadRuntimeConfig();

  const mount = typeof document !== "undefined"
    ? document.getElementById("googleSignIn")
    : null;

  if (mount && runtime.googleClientId) {
    try {
      await renderGoogleSignIn(runtime.googleClientId, mount, (token: string, profile: GoogleProfile) => {
        setIdToken(token);
        const state: BackendAuthState = {
          signedIn: true,
          email: profile.email,
          name: profile.name,
        };
        notify(onAuthChange, state);
        // Exchange the Google ID token for the httpOnly D1 session cookie so
        // cookie-backed backends keep working after a reload.
        void startWebSession(token)
          .catch(() => undefined)
          // Reconcile with the backend profile (name/picture can be richer).
          .then(() => refreshMe())
          .then((next) => notify(onAuthChange, next));
      });
    } catch {
      // Google is optional; the guest path still works.
    }
  }

  let auth = await refreshMe();

  let health: BackendHealth | null = null;
  try {
    health = await checkHealth();
  } catch {
    health = null;
  }

  // On local dev servers where MELODIFY_DEV_LOGIN_EMAIL is explicitly enabled,
  // auto-authenticate with the dev-login bearer token so transcription works
  // out of the box without Google OAuth configured on localhost.
  if (!auth.signedIn && health?.dev_login === true) {
    setIdToken("dev-login");
    auth = await refreshMe();
  }

  notify(onAuthChange, { ...auth, healthy: Boolean(health?.ok) });
  return { runtime, auth, health };
}

/**
 * Without a token, ask the server again whether dev-login is enabled (local worker only) and sign in
 * with it. Covers a page opened before the worker was started. Never overrides a real sign-in.
 */
export async function ensureDevLogin(): Promise<boolean> {
  if (hasIdToken()) return true;
  try {
    const health = await checkHealth();
    if (health?.dev_login === true) {
      setIdToken("dev-login");
      return true;
    }
  } catch {
    /* server still unreachable: the normal sign-in error follows */
  }
  return false;
}

/** Clear the bearer token, revoke the cookie session and Google auto-select. */
export function signOutBackend(): BackendAuthState {
  setIdToken(null);
  void endWebSession();
  signOutGoogle();
  return { signedIn: false };
}

/* ------------------------------------------------------------------ queue */

async function waitForQueue(queueId: string, onStatus?: (status: QueueStatus) => void, signal?: AbortSignal): Promise<TranscribeResponse> {
  for (let attempt = 0; attempt < POLL_LIMIT; attempt++) {
    signal?.throwIfAborted();
    const status = await authorizedFetch(`/api/queue/jobs/${encodeURIComponent(queueId)}`, { signal }).then(readJson<QueueStatus>);
    signal?.throwIfAborted();
    onStatus?.(status);
    if (status.status === "done") {
      if (!status.result) throw new Error("งานเสร็จแล้วแต่ไม่มีผลถอดกลับมา");
      return status.result;
    }
    if (status.status === "error") throw new Error(status.error || "งานถอดเสียงไม่สำเร็จ");
    await abortableDelay(POLL_INTERVAL_MS, signal);
  }
  throw new Error("รอผลถอดนานเกินไป กรุณาตรวจสอบหน้าประวัติงาน");
}

async function fetchSeparatedAudio(jobId: number, signal?: AbortSignal): Promise<Blob | null> {
  try {
    const job = await authorizedFetch(`/api/jobs/${jobId}`, { signal }).then(
      readJson<{ separated_audio_available?: boolean }>,
    );
    if (!job.separated_audio_available) return null;
    const response = await authorizedFetch(`/api/jobs/${jobId}/separated-audio`, { signal });
    if (!response.ok) return null;
    return await response.blob();
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

/**
 * Transcribe the selected audio range.
 *
 * - Consent is mandatory and checked before any work happens.
 * - `useLocalOnnx` keeps audio on-device.
 * - Remote uploads go through the authenticated queue and are re-queued in the
 *   persistent offline queue when the server is unreachable.
 */
export async function submitTranscriptionJob(opts: TranscriptionJobOptions): Promise<TranscriptionJobResult> {
  opts.signal?.throwIfAborted();
  if (!Number.isFinite(opts.start) || !Number.isFinite(opts.end) || opts.end <= opts.start) {
    throw new Error("ช่วงเสียงที่เลือกไม่ถูกต้อง");
  }

  // On-device ONNX never uploads audio, so it must not require upload consent.
  if (opts.useLocalOnnx) {
    const result = await transcribeOnDevice(
      opts.buffer,
      opts.start,
      opts.end,
      { instrument: opts.instrument, lai: opts.lai ?? null, tuning: opts.tuning ?? null },
      (label) => opts.onLocalStep?.(label),
    );
    opts.signal?.throwIfAborted();
    return { result, jobId: null, onDevice: true, separatedAudio: null };
  }

  if (!opts.consentAudio) throw new Error("กรุณายินยอมให้ส่งเสียงไปประมวลผลก่อน");

  const clip = selectedSegmentWav(opts.buffer, opts.start, opts.end, opts.filename);
  const consentAt = new Date().toISOString();

  // The page may have loaded before the local worker started: retry the dev-login check now.
  await ensureDevLogin();
  opts.signal?.throwIfAborted();

  try {
    const response = await transcribe(
      {
        file: clip,
        filename: clip.name,
        start: opts.start,
        end: opts.end,
        instrument: opts.instrument,
        lai: opts.lai ?? "",
        tuning: opts.tuning ?? "",
        separation: opts.separation ?? "auto",
        consentAudio: opts.consentAudio,
        consentStoreAudio: opts.consentStoreAudio,
        consentVersion: CONSENT_VERSION,
        consentAt,
      },
      (status) => opts.onStatus?.(status),
      opts.signal,
    );

    const separatedAudio = response.job_id ? await fetchSeparatedAudio(response.job_id, opts.signal) : null;
    opts.signal?.throwIfAborted();
    return {
      result: response.result,
      jobId: response.job_id ?? null,
      sha: response.sha,
      separatedAudio,
    };
  } catch (error) {
    opts.signal?.throwIfAborted();
    if (!isServerUnavailableError(error)) throw error;
    const pending = await offlineQueue.enqueue({
      filename: clip.name,
      wavBlob: clip,
      duration: opts.end - opts.start,
      instrument: opts.instrument,
      lai: opts.lai ?? "",
      tuning: opts.tuning ?? "",
      separation: opts.separation ?? "auto",
      consentAudio: opts.consentAudio,
      consentStoreAudio: opts.consentStoreAudio,
      consentVersion: CONSENT_VERSION,
      consentAt,
    });
    if (opts.signal?.aborted) {
      await offlineQueue.remove(pending.id);
      opts.signal.throwIfAborted();
    }
    return {
      // An empty sheet is the honest answer: nothing was transcribed yet.
      result: { events: [], instrument: opts.instrument, estimated_bpm: null, detected_root_midi: null, timings_ms: {} },
      jobId: null,
      offline: true,
      pendingId: pending.id,
    };
  }
}

/** Preview a YouTube URL without downloading audio. */
export function previewYoutube(url: string, signal?: AbortSignal): Promise<YoutubePreview> {
  return postJson<YoutubePreview>("/api/youtube/preview", { url }, signal);
}

/** Send a YouTube range to the authenticated queue and wait for the result. */
export async function submitYoutubeImport(url: string, opts: YoutubeImportOptions): Promise<YoutubeImportResult> {
  opts.signal?.throwIfAborted();
  if (!opts.consentAudio) throw new Error("กรุณายินยอมให้ส่งเสียงไปประมวลผลก่อน");
  const preview = await previewYoutube(url, opts.signal);

  const submitted = await postJson<QueueStatus>("/api/youtube/import", {
    url,
    start_sec: opts.start,
    end_sec: opts.end ?? null,
    instrument: opts.instrument ?? "phin",
    lai: opts.lai ?? null,
    tuning: opts.tuning ?? null,
    capo: opts.capo ?? 0,
    separation: opts.separation ?? "auto",
    display_filename: opts.displayFilename ?? null,
    consent_audio: opts.consentAudio,
    consent_store_audio: opts.consentStoreAudio,
    consent_version: CONSENT_VERSION,
    consent_at: new Date().toISOString(),
  }, opts.signal);

  opts.signal?.throwIfAborted();

  opts.onStatus?.(submitted);
  if (submitted.status === "error") throw new Error(submitted.error || "นำเข้าจาก YouTube ไม่สำเร็จ");

  const queueId = (submitted as QueueStatus & { queue_id?: string }).queue_id;
  const response = submitted.status === "done" && submitted.result
    ? submitted.result
    : queueId
      ? await waitForQueue(queueId, opts.onStatus, opts.signal)
      : submitted.result;

  if (!response) throw new Error("นำเข้าจาก YouTube ไม่สำเร็จ");
  const separatedAudio = response.job_id ? await fetchSeparatedAudio(response.job_id, opts.signal) : null;
  opts.signal?.throwIfAborted();
  return {
    result: response.result,
    jobId: response.job_id ?? null,
    sha: response.sha ?? (submitted as QueueStatus & { sha?: string }).sha,
    preview,
    separatedAudio,
  };
}

/** Retry every pending offline upload; returns how many were sent. */
export async function flushOfflineJobs(
  onJobComplete?: (res: TranscribeResponse) => void,
): Promise<{ sent: number; remaining: number }> {
  if (!hasIdToken()) return { sent: 0, remaining: (await offlineQueue.list()).length };
  const result = await offlineQueue.flush({
    isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine !== false),
    hasAuth: hasIdToken,
    submit: async (job: PendingJob) => {
      const file = new File([job.wavBlob], job.filename || "melodify.wav", {
        type: job.wavBlob.type || "audio/wav",
      });
      const response = await transcribe(
        {
          file,
          filename: file.name,
          start: 0,
          end: job.duration,
          instrument: job.instrument,
          lai: job.lai,
          tuning: job.tuning,
          separation: job.separation,
          consentAudio: job.consentAudio,
          consentStoreAudio: job.consentStoreAudio,
          consentVersion: job.consentVersion || CONSENT_VERSION,
          consentAt: job.consentAt,
        },
        () => {},
      );
      onJobComplete?.(response);
    },
  });
  return { sent: result.sent, remaining: result.remaining };
}

/**
 * Editable notes for a share snapshot: prefer the synced sheet, then fall back
 * to the raw composition timeline so shared pages never render 0 notes.
 */
function projectPitchEvents(project: StudioProject): PitchContourEvent[] {
  const sheetNotes = project.sheet?.notes;
  if (sheetNotes && sheetNotes.length) {
    return sheetNotes.map((n) => ({
      start_ms: n.start_ms,
      end_ms: n.end_ms,
      midi_pitch: n.midi,
      confidence: 1,
      legato_marker: n.tag ?? null,
    }));
  }
  const beatMs = project.bpm > 0 ? 60000 / project.bpm : 60000 / 108;
  const events: PitchContourEvent[] = [];
  let cursorMs = 0;
  for (const item of project.compositionItems ?? []) {
    if (item.type === "note") {
      const startMs = typeof item.startMs === "number" ? item.startMs : cursorMs;
      const endMs = typeof item.endMs === "number" ? item.endMs : startMs + item.dur * beatMs;
      events.push({
        start_ms: startMs,
        end_ms: Math.max(startMs + 1, endMs),
        midi_pitch: item.midi,
        confidence: 1,
        legato_marker: item.tag ?? null,
      });
      cursorMs = Math.max(cursorMs, endMs);
    } else if (item.type === "rest") {
      const endMs = typeof item.endMs === "number" ? item.endMs : cursorMs + item.dur * beatMs;
      cursorMs = Math.max(cursorMs, endMs);
    }
  }
  return events;
}

/* --------------------------------------------------------------- projects */

/** Owner-scoped cloud projects shown in the "งานบนเซิร์ฟเวอร์" grid. */
export function fetchCloudProjects(): Promise<Project[]> {
  return projectsApi.list();
}

/** Read one cloud project (sections include the Studio snapshot). */
export function fetchCloudProject(id: string): Promise<Project> {
  return projectsApi.get(id);
}

/**
 * Persist a studio project snapshot to the cloud. Creates the project on first
 * save, then replaces its single snapshot section on every later save.
 */
export async function saveCloudProject(project: StudioProject): Promise<Project> {
  let projectId = project.cloudProjectId ?? null;
  let saved: Project;

  if (!projectId) {
    saved = await projectsApi.create(project.title || "Melodify Project");
    projectId = saved.id;
    project.cloudProjectId = projectId;
  } else {
    saved = await projectsApi.rename(projectId, project.title || "Melodify Project");
  }

  const existing = await projectsApi.get(projectId);
  const start = 0;
  const end = Math.max(
    0.01,
    ...project.layers.flatMap((layer) => layer.clips.map((c) => c.startSec + c.duration)),
  );

  for (const section of existing.sections) {
    await projectsApi.removeSection(projectId, section.id);
  }

  await projectsApi.addSection(projectId, {
    name: project.title || "Melodify Project",
    start_s: start,
    end_s: end,
    content: {
      studio: project,
      // Flat fields `share-view.ts` reads: without these a shared project
      // renders an empty sheet (0 notes).
      instrument: project.instrument,
      lai: project.lai ?? project.sheet?.tuning ?? "auto",
      tuning: project.tuning ?? project.sheet?.tuning ?? "",
      bpm: project.bpm > 0 ? project.bpm : null,
      free: !(project.bpm > 0),
      edited_events: projectPitchEvents(project),
      saved_at: new Date().toISOString(),
      consent_version: CONSENT_VERSION,
    },
    speed: 1,
    loop_start_s: null,
    loop_end_s: null,
    job_id: project.lastJobId ? String(project.lastJobId) : null,
  });

  // `rename` returns the project without the new sections; re-read for a
  // consistent result shape.
  return projectsApi.get(projectId);
}

/** Mint a public share token and the matching share-page URL. */
export async function createCloudShare(projectId: string): Promise<CloudShareResult> {
  const share = await projectsApi.createShare(projectId);
  const origin = typeof location !== "undefined" ? location.origin + location.pathname : "";
  return { share, url: `${origin}#share=${share.token}` };
}

/**
 * Build a self-contained correction bundle (audio + raw + edited data) for
 * offline handoff to a teacher or teammate.
 */
export async function exportTeamCorrection(opts: TeamCorrectionOptions): Promise<TeamCorrectionResult> {
  const bundle = await makeCorrectionBundle(opts.clip, {
    jobId: opts.jobId,
    audioSha: opts.audioSha,
    sourceFilename: opts.sourceFilename,
    rawResult: opts.rawResult,
    editedEvents: opts.editedEvents,
    editOps: opts.editOps,
    meta: opts.meta,
  });

  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
  const base = opts.sourceFilename.replace(/\.[^.]*$/, "") || "melodify";
  return {
    filename: `${base}.correction.json`,
    bundle,
    blob,
    serverPayload: {
      raw_events: opts.rawResult.events ?? [],
      edited_events: opts.editedEvents,
      edit_ops: opts.editOps,
      meta: { ...opts.meta, source_filename: opts.sourceFilename, audio_sha: opts.audioSha },
    },
  };
}
