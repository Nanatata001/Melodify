import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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

test('static routing keeps missing assets uncached and falls back only for page requests', async () => {
  for (const file of ['wrangler.jsonc', 'wrangler.local.jsonc']) {
    const config = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/^\/\/.*$/gm, ''));
    assert.deepEqual(config.assets.run_worker_first, ['/api', '/api/*']);
    assert.equal(config.assets.not_found_handling, undefined);
  }
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(headers, /\/_expo\/static\/\*[\s\S]*immutable/);
  assert.match(headers, /\/assets\/\*[\s\S]*immutable/);
  const env = { ASSETS: { fetch: (request) => new URL(request.url).pathname === '/'
    ? new Response('index') : new Response('missing', { status: 404 }) } };
  for (const path of ['/_expo/static/old.js', '/assets/old.png']) {
    const result = await worker.fetch(new Request(`https://example.com${path}`), env);
    assert.equal(result.status, 404);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  }
  assert.equal(await (await worker.fetch(new Request('https://example.com/studio'), env)).text(), 'index');
});

test('API gate applies limits before proxy and storage and preserves preflight', async () => {
  const calls = [];
  const reject = { limit: async ({ key }) => { calls.push(key); return { success: false }; } };
  const origin = 'https://example.com';
  const env = { RATE_TOTAL: { limit: async () => ({ success: true }) }, RATE_SESSION: reject, RATE_PUBLIC: reject, MELODIFY_BROWSER_ORIGIN: origin };
  for (const path of ['/api/private-projects', '/api/shared-links/abc', '/api/jobs']) {
    const res = await worker.fetch(new Request(`${origin}${path}`, { headers: { origin, authorization: 'Bearer secret-token' } }), env);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '60');
    assert.equal(res.headers.get('access-control-allow-origin'), origin);
  }
  assert.ok(calls.every((key) => key !== 'Bearer secret-token' && /^[0-9a-f]{64}$/.test(key)));
  const before = calls.length;
  const preflight = await worker.fetch(new Request(`${origin}/api/private-projects`, { method: 'OPTIONS', headers: { origin } }), { ...env, MELODIFY_PRIVATE_PROJECTS_ENABLED: 'true', MELODIFY_DB: {} });
  assert.equal(preflight.status, 204);
  assert.equal(calls.length, before);
});

test('API gate rejects unknown paths, unsupported methods, and oversized bodies before forwarding', async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response('ok'); };
    assert.equal((await worker.fetch(new Request('https://example.com/api/unknown'), {})).status, 404);
    assert.equal((await worker.fetch(new Request('https://example.com/api/jobs', { method: 'PATCH' }), {})).status, 405);
    assert.equal((await worker.fetch(new Request('https://example.com/api/projects', { method: 'POST', headers: { 'content-length': String(3 * 1024 * 1024) } }), {})).status, 413);
    assert.equal((await worker.fetch(new Request('https://example.com/api/queue/jobs', { method: 'POST', headers: { 'content-length': String(122 * 1024 * 1024) } }), {})).status, 413);
    assert.equal(calls, 0);
    assert.equal((await worker.fetch(new Request('https://example.com/api/queue/jobs', { method: 'POST', headers: { 'content-length': String(120 * 1024 * 1024) } }), { RATE_TOTAL: { limit: () => { throw Error(); } } })).status, 200);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test('caches hashed files for good, but never the page served in place of a missing one', async () => {
  const get = (path, type) => worker.fetch(new Request(`https://example.com${path}`), {
    ASSETS: { fetch: () => new Response('body', { headers: { 'content-type': type } }) },
  });
  const chunk = await get('/_expo/static/js/web/entry-abc.js', 'text/javascript');
  assert.match(chunk.headers.get('cache-control'), /immutable/);
  assert.equal(await chunk.text(), 'body');
  const missing = await get('/_expo/static/js/web/old-chunk.js', 'text/html; charset=utf-8');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal((await get('/studio', 'text/html')).headers.get('cache-control'), null);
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

function setupDb() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../d1-projects-schema.sql', import.meta.url), 'utf8'));
  const db = {
    prepare: (text) => ({
      bind: (...args) => ({
        first: async () => sql.prepare(text).get(...args) ?? null,
        all: async () => ({ results: sql.prepare(text).all(...args) }),
      }),
    }),
  };
  return { db, sql };
}

test('shared-links returns 503 without falling through to Render when MELODIFY_DB is unbound', async () => {
  const original = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = async () => { called = true; throw new Error('must not wake Render'); };
    const res = await worker.fetch(new Request('https://melodify.nanatata646.workers.dev/api/shared-links/abc123'), {});
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'storage_unavailable' });
    assert.equal(called, false);
  } finally { globalThis.fetch = original; }
});

test('shared-links routes to D1 even when MELODIFY_PRIVATE_PROJECTS_ENABLED is not true', async () => {
  const { db, sql } = setupDb();
  const original = globalThis.fetch;
  const origin = 'https://melodify.nanatata646.workers.dev';
  const env = {
    MELODIFY_BROWSER_ORIGIN: origin,
    MELODIFY_DB: db,
  };
  let currentOwner = 'google:alice';
  let authCalls = 0;
  try {
    globalThis.fetch = async (url) => {
      authCalls++;
      assert.equal(String(url), 'https://melodify-api-x8z0.onrender.com/api/auth/storage-identity');
      return Response.json({ kind: 'native', owner: currentOwner });
    };

    // Authenticated POST creates share link in D1
    const createRes = await worker.fetch(new Request(`${origin}/api/shared-links`, {
      method: 'POST',
      headers: {
        origin,
        authorization: 'Bearer mn_abcdefghijklmnopqrstuvwxyz123456',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        project_id: 'p1',
        title: 'ลายพิณ',
        instrument: 'phin',
        snapshot: { notes: [{ id: 1, midi: 60 }], bars: 4, bpm: 72 },
      }),
    }), env);
    assert.equal(createRes.status, 201);
    assert.equal(createRes.headers.get('access-control-allow-origin'), origin);
    const created = await createRes.json();
    assert.equal(authCalls, 1);

    // Public GET does NOT call upstream auth
    const getRes = await worker.fetch(new Request(`${origin}/api/shared-links/${created.token}`), env);
    assert.equal(getRes.status, 200);
    assert.equal(authCalls, 1);
    const fetched = await getRes.json();
    assert.equal(fetched.title, 'ลายพิณ');
    assert.equal(fetched.snapshot.bpm, 72);

    // Non-owner DELETE is rejected with 403
    currentOwner = 'google:bob';
    const forbiddenDel = await worker.fetch(new Request(`${origin}/api/shared-links/${created.token}`, {
      method: 'DELETE',
      headers: { origin, authorization: 'Bearer mn_abcdefghijklmnopqrstuvwxyz123456' },
    }), env);
    assert.equal(forbiddenDel.status, 403);

    // Owner DELETE revokes link, subsequent public GET returns 410
    currentOwner = 'google:alice';
    const ownerDel = await worker.fetch(new Request(`${origin}/api/shared-links/${created.token}`, {
      method: 'DELETE',
      headers: { origin, authorization: 'Bearer mn_abcdefghijklmnopqrstuvwxyz123456' },
    }), env);
    assert.equal(ownerDel.status, 200);
    assert.deepEqual(await ownerDel.json(), { ok: true, token: created.token });

    const afterRevoke = await worker.fetch(new Request(`${origin}/api/shared-links/${created.token}`), env);
    assert.equal(afterRevoke.status, 410);
    assert.deepEqual(await afterRevoke.json(), { error: 'revoked' });
  } finally {
    globalThis.fetch = original;
    sql.close();
  }
});

test('account deletion clears stored links and projects first, and never reaches the API when it cannot', async () => {
  const original = globalThis.fetch;
  const origin = 'https://melodify.nanatata646.workers.dev';
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../d1-projects-schema.sql', import.meta.url), 'utf8'));
  const add = database.prepare("INSERT INTO shared_links(token, owner_id, project_id, title, instrument, snapshot_json, revoked, created_at, updated_at) VALUES(?,?,'p','t','phin','{}',0,'n','n')");
  add.run('alicelink', 'google:alice');
  add.run('boblink', 'google:bob');
  const db = { prepare: (sql) => ({ bind: (...args) => ({ all: async () => ({ results: database.prepare(sql).all(...args) }) }) }) };
  const reached = [];
  let signedIn = true;
  try {
    globalThis.fetch = async (input, init) => {
      const url = String(input.url ?? input);
      const headers = new Headers(input.headers ?? init?.headers);
      reached.push([new URL(url).pathname, headers.get('x-melodify-edge')]);
      if (!url.endsWith('/storage-identity')) return new Response(null, { status: signedIn ? 200 : 401 });
      return signedIn ? Response.json({ owner: 'google:alice', kind: 'native' }) : new Response(null, { status: 401 });
    };
    const remove = (env) => worker.fetch(new Request(`${origin}/api/account`, {
      method: 'DELETE', headers: { origin, authorization: `Bearer mn_${'a'.repeat(30)}`, 'x-melodify-edge': 'forged' },
    }), { MELODIFY_BROWSER_ORIGIN: origin, MELODIFY_EDGE_SECRET: 'edge-value', ...env });

    assert.equal((await remove({})).status, 503); // no database, as in PR previews
    assert.deepEqual(reached, []);
    signedIn = false;
    assert.equal((await remove({ MELODIFY_DB: db })).status, 401);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM shared_links').get().n, 2);
    signedIn = true;
    reached.length = 0;
    assert.equal((await remove({ MELODIFY_DB: db })).status, 200);
    assert.deepEqual(reached, [['/api/auth/storage-identity', 'edge-value'], ['/api/account', 'edge-value']]);
    assert.deepEqual(database.prepare('SELECT token FROM shared_links').all().map((r) => r.token), ['boblink']);
  } finally { globalThis.fetch = original; }
});
