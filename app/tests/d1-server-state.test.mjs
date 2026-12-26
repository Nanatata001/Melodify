import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../cloudflare-worker.mjs';

const SECRET = 's'.repeat(40);
const URL_ = 'https://example.com/api/server-state';

function setup(size_after) {
  const sql = new DatabaseSync(':memory:');
  const db = { prepare: (text) => ({ bind: (...args) => ({ all: async () => ({ results: sql.prepare(text).all(...args), meta: { size_after } }) }) }) };
  const env = { MELODIFY_DB: db, MELODIFY_STATE_SECRET: SECRET };
  const call = (query = '', body, secret = SECRET) => worker.fetch(new Request(URL_ + query, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { authorization: `Bearer ${secret}` },
  }), env);
  return { sql, env, call };
}

test('server state is hidden without the right secret and never forwarded', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('must not reach the API'); };
    const { call, env } = setup();
    assert.equal((await call('', undefined, 'x'.repeat(40))).status, 404);
    assert.equal((await worker.fetch(new Request(URL_), env)).status, 404);
    env.MELODIFY_STATE_SECRET = 'short';
    assert.equal((await call('', undefined, 'short')).status, 404);
    delete env.MELODIFY_STATE_SECRET;
    assert.equal((await call('', undefined, 'undefined')).status, 404);
  } finally { globalThis.fetch = original; }
});

test('server state returns every change once, in order, with deletions', async () => {
  const { call } = setup();
  const rows = async (after) => (await (await call(`?after=${after}`)).json()).rows;
  assert.deepEqual(await rows(0), []);
  assert.equal((await call('', [['projects', '["a"]', 'one'], ['projects', '["b"]', 'two']])).status, 200);
  assert.equal((await call('', [['projects', '["a"]', null], ['likes', '["ไทย"]', 'three']])).status, 200);
  const all = await rows(0);
  assert.deepEqual(all.map((r) => [r.key, r.data]), [['["b"]', 'two'], ['["a"]', null], ['["ไทย"]', 'three']]);
  assert.equal(new Set(all.map((r) => r.seq)).size, 3);
  assert.deepEqual((await rows(all[0].seq)).map((r) => r.key), ['["a"]', '["ไทย"]']);
  assert.deepEqual(await rows(all[2].seq), []);
});

test('server state pages by size, always moves forward, and forgets old deletions', async () => {
  const { call, sql } = setup();
  await call('?after=0');
  await call('', [['t', '1', 'x'.repeat(600_000)], ['t', '2', 'y'], ['t', '3', null], ['t', '4', 'z']]);
  const seen = [];
  for (let after = 0, rows; ; after = rows.at(-1).seq) {
    ({ rows } = await (await call(`?after=${after}`)).json());
    if (!rows.length) break;
    seen.push(rows.map((r) => r.key).join());
  }
  assert.deepEqual(seen, ['1', '2,3,4']);
  sql.exec('UPDATE server_rows SET updated_at=0');
  await call('', [['t', '5', 'w']]);
  assert.deepEqual(sql.prepare('SELECT key FROM server_rows ORDER BY seq').all().map((r) => r.key), ['1', '2', '4', '5']);
});

test('server state refuses oversized bodies and stops before the database is full', async () => {
  const { call, sql } = setup(450 * 1024 * 1024);
  await call('?after=0');
  assert.equal((await call('', [['t', '1', 'x'.repeat(1_900_000)]])).status, 413);
  assert.equal((await call('', [['t', '1', 'x']])).status, 507);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM server_rows').get().n, 0);
});
