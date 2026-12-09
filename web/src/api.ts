import type { PitchContourEvent, TranscriptionResult } from "./events";
import type { EditOp } from "./editor";
import { abortableDelay } from "./abortable-delay";

export interface TranscribeResponse {
  job_id: number;
  sha: string;
  cached: boolean;
  result: TranscriptionResult;
}

export interface QueueStatus {
  status: "queued" | "running" | "done" | "error";
  step: string;
  step_th: string;
  position: number | null;
  eta_s: number | null;
  result?: TranscribeResponse;
  error?: string;
}

export interface JobSummary {
  id: number;
  created: string;
  filename: string;
  start_s: number;
  end_s: number | null;
  instrument: string;
  lai: string | null;
  edited: boolean;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = (await res.json()).detail ?? msg;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

let apiBase = (import.meta.env.VITE_MELODIFY_API_BASE ?? "").replace(/\/+$/, "");

/** Update the backend API base URL at runtime (HTTPS, local HTTP, or empty for same-origin). */
export function setApiBase(url: string): void {
  const trimmed = url.trim();
  if (!trimmed) {
    apiBase = "";
    return;
  }
  const parsed = new URL(trimmed);
  const localHttp =
    parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if ((parsed.protocol !== "https:" && !localHttp) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("API base ต้องเป็น HTTPS หรือ http://localhost เท่านั้น");
  }
  apiBase = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
}

export function getApiBase(): string {
  return apiBase;
}

export interface RuntimeConfig {
  apiBase: string;
  googleClientId: string;
  feedbackUrl: string;
}

function readEnvString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Load optional runtime overrides from `/config.json` without rebuilding the frontend. */
export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  const envConfig: RuntimeConfig = {
    apiBase: readEnvString(import.meta.env.VITE_MELODIFY_API_BASE).replace(/\/+$/, ""),
    googleClientId: readEnvString(import.meta.env.VITE_GOOGLE_CLIENT_ID),
    feedbackUrl: readEnvString(import.meta.env.VITE_MELODIFY_FEEDBACK_URL),
  };
  let resolved: RuntimeConfig = { ...envConfig };
  try {
    const res = await fetch("/config.json", { cache: "no-store" });
    if (res.ok) {
      const raw: unknown = await res.json();
      if (raw && typeof raw === "object") {
        const record = raw as Record<string, unknown>;
        const pick = (key: keyof RuntimeConfig, fallback: string) => {
          const val = record[key];
          return typeof val === "string" && val.trim() ? val.trim() : fallback;
        };
        resolved = {
          apiBase: pick("apiBase", envConfig.apiBase),
          googleClientId: pick("googleClientId", envConfig.googleClientId),
          feedbackUrl: pick("feedbackUrl", envConfig.feedbackUrl),
        };
      }
    }
  } catch {
    // Missing, offline, or invalid JSON safely falls back to build-time env vars.
  }
  try {
    setApiBase(resolved.apiBase);
  } catch {
    try {
      setApiBase(envConfig.apiBase);
    } catch {
      setApiBase("");
    }
  }
  return { ...resolved, apiBase: getApiBase() };
}

export const apiUrl = (path: string) => `${apiBase}${path}`;
let idToken: string | null = null;

export function setIdToken(token: string | null) {
  idToken = token;
}

export function hasIdToken() {
  return Boolean(idToken);
}

export function currentIdToken() {
  return idToken;
}

/** Fetch public share resources from the configured API origin without auth. */
export function publicFetch(path: string, init: RequestInit = {}) {
  return fetch(apiUrl(path), init);
}

export async function authorizedFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (idToken) headers.set("Authorization", `Bearer ${idToken}`);
  const res = await fetch(apiUrl(path), { ...init, headers, credentials: "include" });
  // Cookie-backed sessions are allowed when no bearer token is present; only a
  // server-side 401 means the caller really has to sign in again.
  if (!idToken && res.status === 401) throw new Error("กรุณาเข้าสู่ระบบด้วย Google ก่อน");
  return res;
}

export interface WebSessionResult {
  email: string;
  session_id: string;
  name?: string;
  picture?: string;
}

/** Exchange a Google ID token for an httpOnly D1 cookie session. */
export function startWebSession(credential: string): Promise<WebSessionResult> {
  return fetch(apiUrl("/api/auth/session"), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential, remember: true }),
  }).then(json<WebSessionResult>);
}

/** Revoke the D1 cookie session on the server (safe when there is none). */
export async function endWebSession(): Promise<void> {
  try {
    await fetch(apiUrl("/api/auth/session"), { method: "DELETE", credentials: "include" });
  } catch {
    // Offline sign-out must still clear local state.
  }
}

export async function transcribe(form: {
  file?: File;
  sha?: string;
  filename: string;
  start: number;
  end: number;
  instrument: string;
  lai: string;
  tuning: string;
  separation?: string;
  consentAudio: boolean;
  consentStoreAudio: boolean;
  consentVersion: string;
  consentAt: string;
}, onProgress: (status: QueueStatus) => void = () => {}, signal?: AbortSignal): Promise<TranscribeResponse> {
  signal?.throwIfAborted();
  if (!hasIdToken()) throw new Error("กรุณาเข้าสู่ระบบด้วย Google ก่อนส่งเสียง");
  if (!form.consentAudio) throw new Error("กรุณายินยอมให้ส่งเสียงไปถอดก่อน");
  const fd = new FormData();
  if (form.file) fd.append("file", form.file, form.file.name);
  else if (form.sha) fd.append("sha", form.sha);
  fd.append("filename", form.filename);
  fd.append("display_filename", form.filename);
  fd.append("consent_audio", String(form.consentAudio));
  fd.append("consent_store_audio", String(form.consentStoreAudio));
  fd.append("consent_version", form.consentVersion);
  fd.append("consent_at", form.consentAt);
  fd.append("start", String(form.start));
  fd.append("end", String(form.end));
  fd.append("instrument", form.instrument);
  fd.append("lai", form.lai);
  fd.append("tuning", form.tuning);
  fd.append("separation", form.separation ?? "none");
  const submitted = await authorizedFetch("/api/queue/jobs", { method: "POST", body: fd, signal }).then(json<{
    queue_id: string;
    status: QueueStatus["status"];
    step: string;
    step_th: string;
    position: number | null;
    eta_s: number | null;
  }>);
  let last: QueueStatus = submitted;
  while (true) {
    signal?.throwIfAborted();
    onProgress(last);
    if (last.status === "done") {
      if (!last.result) throw new Error("งานเสร็จแล้วแต่ไม่มีผลถอดกลับมา");
      return last.result;
    }
    if (last.status === "error") throw new Error(last.error || "งานถอดเสียงไม่สำเร็จ");
    await abortableDelay(1200, signal);
    last = await authorizedFetch(`/api/queue/jobs/${encodeURIComponent(submitted.queue_id)}`, { signal }).then(json<QueueStatus>);
  }
}

export const listJobs = () => authorizedFetch("/api/jobs").then(json<JobSummary[]>);
export const deleteJob = (id: number) =>
  authorizedFetch(`/api/jobs/${id}`, { method: "DELETE" }).then(json<{ ok: boolean }>);

export const getJob = (id: number) =>
  authorizedFetch(`/api/jobs/${id}`).then(
    json<{
      id: number;
      filename: string;
      sha: string;
      start_s: number;
      end_s: number | null;
      instrument: string;
      lai: string | null;
      tuning: string | null;
      result: TranscriptionResult | null;
      edited: { events: PitchContourEvent[]; meta: Record<string, unknown>; edit_ops?: EditOp[] } | null;
    }>,
  );

export const loadAudio = (sha: string): Promise<Blob | null> => authorizedFetch(`/api/audio/${sha}`).then((r) => {
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`โหลดเสียงไม่ได้ (${r.status})`);
  return r.blob();
});

export function saveCorrection(jobId: number, body: unknown) {
  return authorizedFetch(`/api/jobs/${jobId}/corrections`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(json<{ ok: boolean; edit_count: number }>);
}

export function useAsTruth(jobId: number, body: { events: PitchContourEvent[]; tonic_midi: number; split: string; name: string }) {
  return authorizedFetch(`/api/jobs/${jobId}/use-as-truth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(json<{ ok: boolean; clip_id: string; split: string }>);
}

export const deleteAccount = () =>
  authorizedFetch("/api/account", { method: "DELETE" }).then(
    json<{ ok: boolean; status?: "deleted" | "pending"; deleted_jobs?: number; cancelled_queue_jobs?: number }>,
  );

export const checkHealth = () =>
  publicFetch("/api/health").then(
    json<{
      ok: boolean;
      auth_configured?: boolean;
      dev_login?: boolean;
      device?: string;
      youtube_import_enabled?: boolean;
      queue?: { queued: number; running: number; workers: number; avg_job_s: number };
    }>,
  );

/** Return true when an error indicates the browser is offline or the API server is unreachable. */
export function isServerUnavailableError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (error instanceof TypeError) return true;
  if (error instanceof Error && error.name === "NetworkError") return true;
  const msg = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!msg) return false;
  if (/\b(502|503|504)\b/.test(msg)) return true;
  const lower = msg.toLowerCase();
  return (
    lower.includes("failed to fetch") ||
    lower.includes("load failed") ||
    lower.includes("networkerror") ||
    lower.includes("network error")
  );
}
