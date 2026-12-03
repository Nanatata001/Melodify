import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStorageAuthenticator } from '../d1-session-auth.mjs';

const ORIGIN = 'https://app.example.test';
const UPSTREAM = 'https://api.example.test';
const DIGEST = 'a'.repeat(64);
const COOKIE = 'ms1.' + 'a'.repeat(40);
const NATIVE = 'mn_ms1.' + 'b'.repeat(40);
const request = (method, headers = {}) => new Request(`${ORIGIN}/api/private-projects/p1`, { method, headers });
const verified = (kind, owner = 'google:111') => new Response(JSON.stringify({ kind, owner }), { status: 200, headers: { 'Content-Type': 'application/json' } });
function create(fetchImpl) { return createStorageAuthenticator({ upstream: UPSTREAM, browserOrigin: ORIGIN, fetchImpl }); }

test('cookie session validates upstream digest and same-origin writes', async () => {
  let calls = 0;
  const authenticate = create(async (url, init) => {
    calls++;
    assert.equal(String(url), `${UPSTREAM}/api/auth/storage-identity`);
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.get('cookie'), `melodify_session=${COOKIE}`);
    assert.equal(init.headers.get('x-melodify-session'), DIGEST);
    assert.equal(init.headers.get('authorization'), null);
    assert.equal(init.redirect, 'error');
    return verified('cookie');
  });
  const common = { cookie: `other=secret; melodify_session=${COOKIE}`, 'x-melodify-session': DIGEST };
  assert.equal(await authenticate(request('PUT', { ...common, origin: 'https://evil.test' })), null);
  assert.equal(await authenticate(request('PUT', common)), null);
  assert.equal(await authenticate(request('GET', { cookie: common.cookie })), null);
  assert.equal(await authenticate(request('GET', { ...common, cookie: `melodify_session=${COOKIE}; melodify_session=${COOKIE}` })), null);
  assert.equal(calls, 0);
  assert.deepEqual(await authenticate(request('PUT', { ...common, origin: ORIGIN })), { owner: 'google:111', mutationAllowed: true });
  assert.equal(calls, 1);
});

test('native bearer sends no cookie and derives owner exclusively from verified upstream', async () => {
  const authenticate = create(async (_url, init) => {
    assert.equal(init.headers.get('authorization'), `Bearer ${NATIVE}`);
    assert.equal(init.headers.get('cookie'), null);
    return verified('native', 'google:222');
  });
  assert.deepEqual(await authenticate(request('PUT', { authorization: `Bearer ${NATIVE}`, cookie: `melodify_session=${COOKIE}`, 'x-owner': 'google:attacker' })), { owner: 'google:222', mutationAllowed: true });
  assert.equal(await authenticate(request('GET', { authorization: 'Bearer raw-google-id-token' })), null);
});

test('invalid sessions return null but upstream outages and invalid responses throw', async () => {
  const req = request('GET', { cookie: `melodify_session=${COOKIE}`, 'x-melodify-session': DIGEST });
  assert.equal(await create(async () => new Response('', { status: 401 }))(req), null);
  for (const response of [new Response('', { status: 302 }), new Response('', { status: 503 }), verified('native'), verified('cookie', '')]) {
    await assert.rejects(() => create(async () => response)(req));
  }
  await assert.rejects(() => create(async () => { throw new Error('network'); })(req));
  assert.throws(() => createStorageAuthenticator({ upstream: 'http://evil.test', browserOrigin: ORIGIN }));
});

test('http localhost is accepted only when local development is explicitly allowed', async () => {
  const local = {
    upstream: 'http://localhost:8000',
    browserOrigin: 'http://localhost:8787',
    fetchImpl: async url => {
      assert.equal(String(url), 'http://localhost:8000/api/auth/storage-identity');
      return verified('native');
    },
  };
  assert.throws(() => createStorageAuthenticator(local), TypeError);
  assert.throws(() => createStorageAuthenticator({ ...local, upstream: 'http://127.0.0.1:8000' }), TypeError);
  const authenticate = createStorageAuthenticator({ ...local, allowLocalhost: true });
  const req = new Request('http://localhost:8787/api/private-projects/p1', { headers: { authorization: `Bearer ${NATIVE}` } });
  assert.deepEqual(await authenticate(req), { owner: 'google:111', mutationAllowed: true });
});

test('http non-localhost and malformed local origins stay rejected even when allowed', () => {
  const base = { upstream: 'https://api.example.test', browserOrigin: ORIGIN, allowLocalhost: true };
  assert.throws(() => createStorageAuthenticator({ ...base, upstream: 'http://evil.test' }), TypeError);
  assert.throws(() => createStorageAuthenticator({ ...base, upstream: 'http://localhost.evil.test' }), TypeError);
  assert.throws(() => createStorageAuthenticator({ ...base, browserOrigin: 'http://evil.test' }), TypeError);
  assert.throws(() => createStorageAuthenticator({ ...base, upstream: 'http://localhost:8000/' }), TypeError);
  assert.throws(() => createStorageAuthenticator({ ...base, upstream: 'http://localhost:8000/api' }), TypeError);
  assert.throws(() => createStorageAuthenticator({ ...base, browserOrigin: 'http://localhost:8787/app' }), TypeError);
});
