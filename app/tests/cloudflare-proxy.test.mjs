import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../cloudflare-worker.mjs';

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

test('scheduled cron pings Render health endpoint to prevent sleep', async () => {
  const original = globalThis.fetch;
  let calledUrl = '';
  const pending = [];
  try {
    globalThis.fetch = async (url) => {
      calledUrl = String(url);
      return new Response('{"ok":true}');
    };
    await worker.scheduled({}, {}, { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    assert.equal(calledUrl, 'https://melodify-api-x8z0.onrender.com/api/health');
  } finally { globalThis.fetch = original; }
});
