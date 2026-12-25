import { handlePrivateProjects, handleSharedLinks } from './d1-projects.mjs';
import { createStorageAuthenticator } from './d1-session-auth.mjs';

const API_ORIGIN = 'https://melodify-api-x8z0.onrender.com';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
/** Expo puts a content hash in these names, so a file never changes under its URL. */
const HASHED_FILE_PATH = /^\/(?:_expo\/static|assets)\//;
const PRIVATE_PROJECTS_PATH = /^\/api\/private-projects(?:\/|$)/;
const SHARED_LINKS_PATH = /^\/api\/shared-links(?:\/|$)/;
const MIN_KEEPALIVE_MS = 4 * 60_000;
const MAX_KEEPALIVE_MS = 10 * 60_000;
const MAX_JITTER_MS = 25_000;
const RETRY_STATUSES = new Set([502, 503, 504]);

let lastPingAt = 0;
let nextGapMs = MIN_KEEPALIVE_MS;

// Local development only: an explicitly configured loopback API origin.
function upstreamFor(env) {
  if (env.MELODIFY_LOCAL_DEV !== 'true') return API_ORIGIN;
  try {
    const url = new URL(env.MELODIFY_API_ORIGIN);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && LOCAL_HOSTS.has(url.hostname) && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password) return url.origin;
  } catch {}
  return API_ORIGIN;
}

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

function withAllowedOrigin(response, origin, allowedOrigin) {
  if (!origin || origin !== allowedOrigin) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Credentials', 'true');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Melodify-Session');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  headers.append('Vary', 'Origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function privateProjects(request, env) {
  const jsonError = (status, error) => Response.json({ error }, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
  if (env.MELODIFY_PRIVATE_PROJECTS_ENABLED !== 'true') return jsonError(503, 'storage_unavailable');
  if (!env.MELODIFY_DB || typeof env.MELODIFY_BROWSER_ORIGIN !== 'string') return jsonError(503, 'storage_unavailable');

  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    if (origin !== env.MELODIFY_BROWSER_ORIGIN) return jsonError(403, 'forbidden');
    return withAllowedOrigin(new Response(null, { status: 204 }), origin, env.MELODIFY_BROWSER_ORIGIN);
  }

  try {
    const authenticate = createStorageAuthenticator({
      upstream: upstreamFor(env),
      browserOrigin: env.MELODIFY_BROWSER_ORIGIN,
      allowLocalhost: env.MELODIFY_LOCAL_DEV === 'true',
    });
    const response = await handlePrivateProjects(request, env.MELODIFY_DB, authenticate);
    return withAllowedOrigin(response, origin, env.MELODIFY_BROWSER_ORIGIN);
  } catch {
    // Avoid exposing SQL, account, upstream, or D1 errors to an unauthenticated caller.
    return jsonError(503, 'storage_unavailable');
  }
}

async function sharedLinks(request, env) {
  const jsonError = (status, error) => Response.json({ error }, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
  if (!env.MELODIFY_DB) return jsonError(503, 'storage_unavailable');

  const origin = request.headers.get('origin');
  const browserOrigin = typeof env.MELODIFY_BROWSER_ORIGIN === 'string' ? env.MELODIFY_BROWSER_ORIGIN : null;
  if (request.method === 'OPTIONS') {
    if (!browserOrigin || origin !== browserOrigin) return jsonError(403, 'forbidden');
    return withAllowedOrigin(new Response(null, { status: 204 }), origin, browserOrigin);
  }

  try {
    const authenticate = browserOrigin
      ? createStorageAuthenticator({
          upstream: upstreamFor(env),
          browserOrigin,
          allowLocalhost: env.MELODIFY_LOCAL_DEV === 'true',
        })
      : async () => null;
    const response = await handleSharedLinks(request, env.MELODIFY_DB, authenticate);
    return browserOrigin ? withAllowedOrigin(response, origin, browserOrigin) : response;
  } catch {
    return jsonError(503, 'storage_unavailable');
  }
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
    if (PRIVATE_PROJECTS_PATH.test(url.pathname)) {
      return privateProjects(request, env);
    }
    if (SHARED_LINKS_PATH.test(url.pathname)) {
      return sharedLinks(request, env);
    }
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      const res = await env.ASSETS.fetch(request);
      if (!HASHED_FILE_PATH.test(url.pathname)) return res;
      // A chunk from an older deploy falls back to index.html: never let that page be cached under a script's name.
      if (res.headers.get('content-type')?.includes('text/html')) {
        return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      }
      const cached = new Response(res.body, res);
      if (res.ok || res.status === 304) cached.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      return cached;
    }
    const target = new URL(url.pathname + url.search, upstreamFor(env));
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
