import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiUrl,
  getApiBase,
  isServerUnavailableError,
  loadRuntimeConfig,
  setApiBase,
} from "./api";
import {
  createMemoryQueueStorage,
  createOfflineQueue,
  offlineQueue,
  type PendingJob,
} from "./offline-queue";

function makeSampleJob(filename = "sample.wav"): Omit<PendingJob, "id" | "createdAt"> {
  return {
    filename,
    wavBlob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/wav" }),
    duration: 12.5,
    instrument: "phin",
    lai: "lai_yai",
    tuning: "standard",
    separation: "none",
    consentAudio: true,
    consentStoreAudio: false,
    consentVersion: "v1",
    consentAt: "2026-11-26T00:00:00.000Z",
  };
}

describe("offlineQueue", () => {
  it("exports a lazy default singleton without touching IndexedDB at import time", () => {
    expect(typeof offlineQueue.enqueue).toBe("function");
    expect(typeof offlineQueue.list).toBe("function");
    expect(typeof offlineQueue.remove).toBe("function");
    expect(typeof offlineQueue.flush).toBe("function");
  });

  it("enqueues, lists, and removes pending jobs", async () => {
    const queue = createOfflineQueue(createMemoryQueueStorage());
    expect(await queue.list()).toEqual([]);

    const first = await queue.enqueue(makeSampleJob("first.wav"));
    const second = await queue.enqueue(makeSampleJob("second.wav"));

    expect(first.id).toBeTruthy();
    expect(second.id).toBeTruthy();
    expect(first.id).not.toBe(second.id);
    expect(Date.parse(first.createdAt)).not.toBeNaN();

    const listed = await queue.list();
    expect(listed.map((j) => j.filename)).toEqual(["first.wav", "second.wav"]);

    await queue.remove(first.id);
    const afterRemove = await queue.list();
    expect(afterRemove.map((j) => j.id)).toEqual([second.id]);
  });

  it("skips flush when offline or unauthenticated without deleting items", async () => {
    const queue = createOfflineQueue(createMemoryQueueStorage());
    await queue.enqueue(makeSampleJob("a.wav"));
    await queue.enqueue(makeSampleJob("b.wav"));

    const submit = vi.fn(async () => {});

    const offlineRes = await queue.flush({
      isOnline: () => false,
      hasAuth: () => true,
      submit,
    });
    expect(offlineRes).toEqual({ sent: 0, remaining: 2, stoppedOffline: true });
    expect(submit).not.toHaveBeenCalled();

    const noAuthRes = await queue.flush({
      isOnline: () => true,
      hasAuth: () => false,
      submit,
    });
    expect(noAuthRes).toEqual({ sent: 0, remaining: 2, stoppedOffline: true });
    expect(submit).not.toHaveBeenCalled();
    expect((await queue.list())).toHaveLength(2);
  });

  it("retains item with lastError and stops loop on transient errors", async () => {
    const queue = createOfflineQueue(createMemoryQueueStorage());
    const first = await queue.enqueue(makeSampleJob("first.wav"));
    const second = await queue.enqueue(makeSampleJob("second.wav"));

    const submittedIds: string[] = [];
    const onError = vi.fn();

    const res = await queue.flush({
      isOnline: () => true,
      hasAuth: () => true,
      submit: async (job) => {
        submittedIds.push(job.id);
        if (job.id === first.id) {
          throw new TypeError("Failed to fetch");
        }
      },
      onError,
    });

    expect(res).toEqual({ sent: 0, remaining: 2, stoppedOffline: true });
    expect(submittedIds).toEqual([first.id]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].lastError).toBe("Failed to fetch");
    expect(onError.mock.calls[0][2]).toBe(true);

    const remaining = await queue.list();
    expect(remaining).toHaveLength(2);
    expect(remaining.find((j) => j.id === first.id)?.lastError).toBe("Failed to fetch");
    expect(remaining.find((j) => j.id === second.id)?.lastError).toBeUndefined();
  });

  it("keeps item with lastError on permanent error and continues to remaining jobs", async () => {
    const queue = createOfflineQueue(createMemoryQueueStorage());
    const bad = await queue.enqueue(makeSampleJob("bad.wav"));
    const good = await queue.enqueue(makeSampleJob("good.wav"));

    const onDone = vi.fn();
    const onError = vi.fn();

    const res = await queue.flush({
      isOnline: () => true,
      hasAuth: () => true,
      submit: async (job) => {
        if (job.id === bad.id) {
          throw new Error("422 Invalid audio format");
        }
      },
      onDone,
      onError,
    });

    expect(res).toEqual({ sent: 1, remaining: 1, stoppedOffline: false });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0].id).toBe(good.id);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][2]).toBe(false);

    const remaining = await queue.list();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(bad.id);
    expect(remaining[0].lastError).toBe("422 Invalid audio format");
  });

  it("clears the queue when all items flush successfully", async () => {
    const queue = createOfflineQueue(createMemoryQueueStorage());
    await queue.enqueue(makeSampleJob("one.wav"));
    await queue.enqueue(makeSampleJob("two.wav"));

    const doneNames: string[] = [];
    const res = await queue.flush({
      isOnline: () => true,
      hasAuth: () => true,
      submit: async () => {},
      onDone: (job) => doneNames.push(job.filename),
    });

    expect(res).toEqual({ sent: 2, remaining: 0, stoppedOffline: false });
    expect(doneNames).toEqual(["one.wav", "two.wav"]);
    expect(await queue.list()).toEqual([]);
  });
});

describe("api runtime configuration and error helpers", () => {
  const originalBase = getApiBase();

  afterEach(() => {
    setApiBase(originalBase);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("validates and normalizes apiBase via setApiBase / getApiBase", () => {
    setApiBase("https://worker.tailnet.ts.net///");
    expect(getApiBase()).toBe("https://worker.tailnet.ts.net");
    expect(apiUrl("/api/health")).toBe("https://worker.tailnet.ts.net/api/health");

    setApiBase("http://127.0.0.1:8000/");
    expect(getApiBase()).toBe("http://127.0.0.1:8000");

    setApiBase("");
    expect(getApiBase()).toBe("");
    expect(apiUrl("/api/health")).toBe("/api/health");

    expect(() => setApiBase("http://insecure.example.com")).toThrow();
    expect(() => setApiBase("not a url")).toThrow();
  });

  it("loads /config.json with no-store and merges non-empty overrides over env defaults", async () => {
    vi.stubEnv("VITE_MELODIFY_API_BASE", "https://env.example.org/");
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "env-client-id");
    vi.stubEnv("VITE_MELODIFY_FEEDBACK_URL", "https://env.example.org/feedback");

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          apiBase: "https://runtime.ts.net/",
          googleClientId: "",
          feedbackUrl: "https://forms.example.com/melodify",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const cfg = await loadRuntimeConfig();
    expect(fetchMock).toHaveBeenCalledWith("/config.json", { cache: "no-store" });
    expect(cfg).toEqual({
      apiBase: "https://runtime.ts.net",
      googleClientId: "env-client-id",
      feedbackUrl: "https://forms.example.com/melodify",
    });
    expect(getApiBase()).toBe("https://runtime.ts.net");
  });

  it("falls back safely to env vars when /config.json fails or returns invalid JSON", async () => {
    vi.stubEnv("VITE_MELODIFY_API_BASE", "https://fallback.example.org");
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "fallback-client");
    vi.stubEnv("VITE_MELODIFY_FEEDBACK_URL", "");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("{not-json", { status: 200 })));
    const cfgInvalid = await loadRuntimeConfig();
    expect(cfgInvalid).toEqual({
      apiBase: "https://fallback.example.org",
      googleClientId: "fallback-client",
      feedbackUrl: "",
    });
    expect(getApiBase()).toBe("https://fallback.example.org");

    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const cfgOffline = await loadRuntimeConfig();
    expect(cfgOffline.apiBase).toBe("https://fallback.example.org");
  });

  it("detects server-unavailable and offline errors", () => {
    expect(isServerUnavailableError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isServerUnavailableError(new Error("502"))).toBe(true);
    expect(isServerUnavailableError(new Error("HTTP 503 Service Unavailable"))).toBe(true);
    expect(isServerUnavailableError(new Error("504 Gateway Timeout"))).toBe(true);
    expect(isServerUnavailableError(new Error("Load failed"))).toBe(true);
    expect(isServerUnavailableError(new Error("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isServerUnavailableError(new Error("422 Unprocessable Entity"))).toBe(false);
    expect(isServerUnavailableError(new Error("401 Unauthorized"))).toBe(false);
  });
});
