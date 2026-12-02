const API_ORIGIN = 'https://melodify-api-x8z0.onrender.com';
const MIN_KEEPALIVE_MS = 4 * 60_000;
const MAX_KEEPALIVE_MS = 10 * 60_000;
const MAX_JITTER_MS = 25_000;
const RETRY_STATUSES = new Set([502, 503, 504]);

let lastPingAt = 0;
let nextGapMs = MIN_KEEPALIVE_MS;

function randomGapMs(rand = Math.random) {
  return MIN_KEEPALIVE_MS + Math.floor(rand() * (MAX_KEEPALIVE_MS - MIN_KEEPALIVE_MS + 1));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resetKeepAliveState() {
  lastPingAt = 0;
  nextGapMs = MIN_KEEPALIVE_MS;
}

export async function pingWithRetry(opts = {}) {
  const delay = opts.sleep ?? sleep;
  const maxAttempts = opts.maxAttempts ?? 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(`${API_ORIGIN}/api/health`, {
        method: 'GET',
        headers: { 'user-agent': 'melodify-keepalive/1.0' },
      });
      if (!RETRY_STATUSES.has(res.status) || attempt === maxAttempts) return res;
    } catch (err) {
      if (attempt === maxAttempts) return undefined;
    }
    await delay(attempt * 3000);
  }
  return undefined;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }
    const target = new URL(url.pathname + url.search, API_ORIGIN);
    return fetch(new Request(target, request), { redirect: 'manual' });
  },

  async scheduled(controller, env, ctx) {
    const now = controller?.scheduledTime ?? Date.now();
    if (lastPingAt > 0 && now - lastPingAt < nextGapMs) {
      return;
    }
    const rand = env?.__rand ?? Math.random;
    const delay = env?.__sleep ?? sleep;
    lastPingAt = now;
    nextGapMs = randomGapMs(rand);

    const run = async () => {
      const jitterMs = Math.floor(rand() * MAX_JITTER_MS);
      if (jitterMs > 0) await delay(jitterMs);
      await pingWithRetry({ sleep: delay });
    };

    const task = run().catch(() => undefined);
    if (ctx?.waitUntil) ctx.waitUntil(task);
    else await task;
  },
};
