/**
 * Jobs transcribed on this device, kept in IndexedDB (audio + result + edits), so the phone
 * app has history and saved corrections without the PC server.
 */
import type { PitchContourEvent, TranscriptionResult } from "./events";
import type { EditOp } from "./editor";
import type { PracticeState } from "./practice-state";

export interface LocalJob {
  id?: number;
  created: string;
  filename: string;
  audioKey: string;
  start_s: number;
  end_s: number;
  instrument: string;
  lai: string;
  tuning: string;
  result: TranscriptionResult;
  edited: { events: PitchContourEvent[]; meta: Record<string, unknown>; saved: string; edit_ops?: EditOp[] } | null;
  /** A score composed without audio. Such jobs intentionally have no audio record. */
  manual?: { bpm: number; beatsPerBar: number; subdivision: number; bars: number };
  /** Saved practice speed and A-B loop state for this recording. */
  practice?: PracticeState;
}

const DB = "melodify";
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    // Another tab holding an old connection can block us forever; give up instead of hanging the UI.
    const timer = setTimeout(() => reject(new Error("ที่เก็บข้อมูลในเครื่องไม่ตอบ ลองปิดแท็บ Melodify อื่นแล้วโหลดหน้าใหม่")), 5000);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore("jobs", { keyPath: "id", autoIncrement: true });
      d.createObjectStore("audio"); // key: audioKey -> { blob, name }
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const d = req.result;
      // Let a newer version (or a delete) in another tab proceed: close and reopen on next use.
      d.onversionchange = () => {
        d.close();
        dbp = null;
      };
      resolve(d);
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error);
    };
  }).catch((e) => {
    dbp = null; // retry on the next call
    throw e;
  }));
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req.result);
    t.onerror = t.onabort = () => reject(t.error ?? req.error);
  });
}

/** Same file picked again (name, size, date) reuses its stored audio. */
export const audioKeyOf = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

export async function saveAudio(key: string, file: File): Promise<void> {
  const have = await tx("audio", "readonly", (s) => s.count(key));
  if (!have) await tx("audio", "readwrite", (s) => s.put({ blob: file, name: file.name, type: file.type }, key));
  // ask the browser not to evict our data under storage pressure (best effort)
  navigator.storage?.persist?.().catch(() => {});
}

export async function loadAudio(key: string): Promise<File | null> {
  const r = await tx<{ blob: Blob; name: string; type: string } | undefined>("audio", "readonly", (s) => s.get(key));
  return r ? new File([r.blob], r.name, { type: r.type }) : null;
}

export const addJob = (job: LocalJob) => tx<IDBValidKey>("jobs", "readwrite", (s) => s.add(job)).then(Number);
export const getJob = (id: number) => tx<LocalJob | undefined>("jobs", "readonly", (s) => s.get(id));
export const putJob = (job: LocalJob) => tx("jobs", "readwrite", (s) => s.put(job));
export const listJobs = () => tx<LocalJob[]>("jobs", "readonly", (s) => s.getAll()).then((j) => j.reverse());

export async function deleteJob(id: number): Promise<void> {
  const job = await getJob(id);
  await tx("jobs", "readwrite", (s) => s.delete(id));
  if (job && !(await listJobs()).some((j) => j.audioKey === job.audioKey)) await tx("audio", "readwrite", (s) => s.delete(job.audioKey));
}
