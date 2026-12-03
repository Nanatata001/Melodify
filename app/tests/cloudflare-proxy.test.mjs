import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { resetKeepAliveState } from '../cloudflare-worker.mjs';

test('forwards API requests and preserves cookies and responses', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (req) => {
      assert.equal(req.url, 'https://melodify-api-x8z0.onrender.com/api/auth/session?x=1');
      assert.equal(req.method, 'POST');
      assert.equal(req.headers.get('origin'), 'https://melodify.nanatata646.workers.dev');
      assert.equal(req.headers.get('cookie'), 'session=existing');
      assert.equal(await req.text(), 'payload');
      return new Response('ok', { headers: { 'set-cookie': 'session=new; Path=/api; Secure; HttpOnly; SameSite=Lax' } });
    };
    const request = new Request('https://melodify.nanatata646.workers.dev/api/auth/session?x=1', {
      method: 'POST', headers: { origin: 'https://melodify.nanatata646.workers.dev', cookie: 'session=existing' }, body: 'payload',
    });
    const result = await worker.fetch(request, {});
    assert.match(result.headers.get('set-cookie'), /session=new/);
    assert.equal(await result.text(), 'ok');
  } finally { globalThis.fetch = original; }
});

test('serves non-API routes as static assets', async () => {
  const result = await worker.fetch(new Request('https://example.com/projects'), {
    ASSETS: { fetch: () => new Response('app') },
  });
  assert.equal(await result.text(), 'app');
});

test('private project storage stays closed unless explicitly enabled', async () => {
  const original = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = async () => { called = true; throw new Error('must stay disabled'); };
    const result = await worker.fetch(new Request('https://melodify.nanatata646.workers.dev/api/private-projects'), {});
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), { error: 'storage_unavailable' });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(called, false);
  } finally { globalThis.fetch = original; }
});

test('private project preflight allows only the configured browser origin', async () => {
  const env = {
    MELODIFY_PRIVATE_PROJECTS_ENABLED: 'true',
    MELODIFY_BROWSER_ORIGIN: 'https://melodify.nanatata646.workers.dev',
    MELODIFY_DB: {},
  };
  const allowed = await worker.fetch(new Request(`${env.MELODIFY_BROWSER_ORIGIN}/api/private-projects`, {
    method: 'OPTIONS', headers: { origin: env.MELODIFY_BROWSER_ORIGIN },
  }), env);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), env.MELODIFY_BROWSER_ORIGIN);
  assert.match(allowed.headers.get('access-control-allow-headers'), /X-Melodify-Session/);

  const denied = await worker.fetch(new Request(`${env.MELODIFY_BROWSER_ORIGIN}/api/private-projects`, {
    method: 'OPTIONS', headers: { origin: 'https://attacker.example' },
  }), env);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('private project auth distinguishes an invalid session from an upstream outage', async () => {
  const original = globalThis.fetch;
  const env = {
    MELODIFY_PRIVATE_PROJECTS_ENABLED: 'true',
    MELODIFY_BROWSER_ORIGIN: 'https://melodify.nanatata646.workers.dev',
    MELODIFY_DB: { prepare() { throw new Error('should not query for rejected sessions'); } },
  };
  const request = () => new Request(`${env.MELODIFY_BROWSER_ORIGIN}/api/private-projects`, {
    headers: {
      origin: env.MELODIFY_BROWSER_ORIGIN,
      cookie: 'melodify_session=abcdefghijklmnopqrstuvwxyz123456',
      'x-melodify-session': 'a'.repeat(64),
    },
  });
  try {
    globalThis.fetch = async () => new Response('unauthorized', { status: 401 });
    const denied = await worker.fetch(request(), env);
    assert.equal(denied.status, 401);

    globalThis.fetch = async () => new Response('temporary failure', { status: 503 });
    const unavailable = await worker.fetch(request(), env);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'authentication_unavailable' });
  } finally { globalThis.fetch = original; }
});

test('local API origin is used only when local development is enabled and loopback', async () => {
  const original = globalThis.fetch;
  const calls = [];
  const request = () => new Request('https://melodify.nanatata646.workers.dev/api/health?x=1');
  const render = 'https://melodify-api-x8z0.onrender.com/api/health?x=1';
  try {
    globalThis.fetch = async (req) => {
      calls.push(req.url);
      return new Response('ok');
    };
    await worker.fetch(request(), { MELODIFY_LOCAL_DEV: 'true', MELODIFY_API_ORIGIN: 'http://localhost:8000' });
    assert.equal(calls.at(-1), 'http://localhost:8000/api/health?x=1');
    await worker.fetch(request(), { MELODIFY_LOCAL_DEV: 'true', MELODIFY_API_ORIGIN: 'http://127.0.0.1:8000' });
    assert.equal(calls.at(-1), 'http://127.0.0.1:8000/api/health?x=1');
    await worker.fetch(request(), { MELODIFY_LOCAL_DEV: 'true', MELODIFY_API_ORIGIN: 'http://attacker.example' });
    assert.equal(calls.at(-1), render);
    await worker.fetch(request(), { MELODIFY_API_ORIGIN: 'http://localhost:8000' });
    assert.equal(calls.at(-1), render);
    await worker.fetch(request(), { MELODIFY_LOCAL_DEV: 'true', MELODIFY_API_ORIGIN: 'http://localhost:8000/api' });
    assert.equal(calls.at(-1), render);
  } finally {
    globalThis.fetch = original;
  }
});

test('local development sends private project auth to the local upstream', async () => {
  const original = globalThis.fetch;
  const env = {
    MELODIFY_PRIVATE_PROJECTS_ENABLED: 'true',
    MELODIFY_LOCAL_DEV: 'true',
    MELODIFY_API_ORIGIN: 'http://localhost:8000',
    MELODIFY_BROWSER_ORIGIN: 'http://localhost:8787',
    MELODIFY_DB: {},
  };
  try {
    globalThis.fetch = async (url) => {
      assert.equal(String(url), 'http://localhost:8000/api/auth/storage-identity');
      return new Response('unauthorized', { status: 401 });
    };
    const request = new Request(`${env.MELODIFY_BROWSER_ORIGIN}/api/private-projects`, {
      headers: {
        origin: env.MELODIFY_BROWSER_ORIGIN,
        cookie: 'melodify_session=abcdefghijklmnopqrstuvwxyz123456',
        'x-melodify-session': 'a'.repeat(64),
      },
    });
    const denied = await worker.fetch(request, env);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('access-control-allow-origin'), env.MELODIFY_BROWSER_ORIGIN);
  } finally {
    globalThis.fetch = original;
  }
});

test('scheduled cron pings Render at randomized 4-10 min intervals and retries 503', async () => {
  resetKeepAliveState();
  const original = globalThis.fetch;
  const calls = [];
  const env = { __rand: () => 0.5, __sleep: async () => undefined }; // 0.5 -> 7 min gap
  const runTick = async (scheduledTime) => {
    const pending = [];
    await worker.scheduled({ scheduledTime }, env, { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
  };
  try {
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (calls.length === 1) return new Response('starting', { status: 503 });
      return new Response('{"ok":true}', { status: 200 });
    };
    const t0 = 1_700_000_000_000;
    await runTick(t0); // first ping: 503 -> retried -> 200
    assert.equal(calls.length, 2);
    assert.equal(calls[0], 'https://melodify-api-x8z0.onrender.com/api/health');

    await runTick(t0 + 4 * 60_000); // 4 min < 7 min -> skipped
    assert.equal(calls.length, 2);

    await runTick(t0 + 6 * 60_000); // 6 min < 7 min -> skipped
    assert.equal(calls.length, 2);

    await runTick(t0 + 8 * 60_000); // 8 min >= 7 min -> pings again
    assert.equal(calls.length, 3);
  } finally { globalThis.fetch = original; }
});
