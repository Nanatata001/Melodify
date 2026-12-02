import { isServerUnavailableError } from "./api";

export interface PendingJob {
  id: string;
  createdAt: string;
  filename: string;
  wavBlob: Blob;
  duration: number;
  instrument: string;
  lai: string;
  tuning: string;
  separation: string;
  consentAudio: boolean;
  consentStoreAudio: boolean;
  consentVersion: string;
  consentAt: string;
  lastError?: string;
}

export interface PendingQueueStorage {
  list(): Promise<PendingJob[]>;
  put(job: PendingJob): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface FlushOptions {
  isOnline: () => boolean;
  hasAuth: () => boolean;
  submit: (job: PendingJob) => Promise<void>;
  isTransient?: (err: unknown) => boolean;
  onDone?: (job: PendingJob) => void;
  onError?: (job: PendingJob, err: unknown, transient: boolean) => void;
}

export interface FlushResult {
  sent: number;
  remaining: number;
  stoppedOffline: boolean;
}

export interface OfflineQueue {
  enqueue(item: Omit<PendingJob, "id" | "createdAt">): Promise<PendingJob>;
  list(): Promise<PendingJob[]>;
  remove(id: string): Promise<void>;
  flush(opts: FlushOptions): Promise<FlushResult>;
}

const DB_NAME = "melodify-offline";
const STORE_NAME = "pending";
const DB_VERSION = 1;

function sortJobs(jobs: PendingJob[]): PendingJob[] {
  return jobs.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function openPendingDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openPendingDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    let req: IDBRequest<T>;
    try {
      req = run(store);
    } catch (err) {
      db.close();
      reject(err);
      return;
    }
    let result: T;
    req.onsuccess = () => {
      result = req.result;
    };
    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? req.error ?? new Error("IndexedDB transaction failed"));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    };
  });
}

/** Lazy IndexedDB storage adapter; safe to instantiate in Node without touching `indexedDB`. */
export function createIndexedDbQueueStorage(): PendingQueueStorage {
  return {
    async list() {
      const rows = await withStore<PendingJob[]>("readonly", (s) => s.getAll());
      return sortJobs(rows ?? []);
    },
    async put(job) {
      await withStore("readwrite", (s) => s.put(job));
    },
    async remove(id) {
      await withStore("readwrite", (s) => s.delete(id));
    },
  };
}

/** In-memory storage adapter for unit tests and non-IndexedDB environments. */
export function createMemoryQueueStorage(): PendingQueueStorage {
  const items = new Map<string, PendingJob>();
  return {
    async list() {
      return sortJobs(Array.from(items.values()));
    },
    async put(job) {
      items.set(job.id, { ...job });
    },
    async remove(id) {
      items.delete(id);
    },
  };
}

function generateJobId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Create a persistent pending-upload queue backed by the given storage adapter. */
export function createOfflineQueue(
  storage: PendingQueueStorage = createIndexedDbQueueStorage(),
): OfflineQueue {
  return {
    async enqueue(item) {
      const job: PendingJob = {
        ...item,
        id: generateJobId(),
        createdAt: new Date().toISOString(),
      };
      await storage.put(job);
      return job;
    },

    list() {
      return storage.list();
    },

    remove(id) {
      return storage.remove(id);
    },

    async flush(opts) {
      const jobs = await storage.list();
      if (!opts.isOnline() || !opts.hasAuth()) {
        return { sent: 0, remaining: jobs.length, stoppedOffline: true };
      }

      const classifyTransient = opts.isTransient ?? isServerUnavailableError;
      let sent = 0;

      for (const job of jobs) {
        if (!opts.isOnline() || !opts.hasAuth()) {
          const remaining = (await storage.list()).length;
          return { sent, remaining, stoppedOffline: true };
        }
        try {
          await opts.submit(job);
          await storage.remove(job.id);
          sent += 1;
          opts.onDone?.(job);
        } catch (err) {
          const transient = classifyTransient(err);
          const message = err instanceof Error ? err.message : String(err);
          const updated: PendingJob = { ...job, lastError: message };
          await storage.put(updated);
          opts.onError?.(updated, err, transient);
          if (transient) {
            const remaining = (await storage.list()).length;
            return { sent, remaining, stoppedOffline: true };
          }
        }
      }

      const remaining = (await storage.list()).length;
      return { sent, remaining, stoppedOffline: false };
    },
  };
}

export const offlineQueue = createOfflineQueue();
