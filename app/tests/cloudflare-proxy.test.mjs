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
