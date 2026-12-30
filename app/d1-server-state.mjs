// Durable copy of the API's own tables, because Render's disk is wiped on every restart.
// Only the API may call this (shared secret). Rows are opaque here; see worker/melodify/state_sync.py.
const MAX_BODY = 1_900_000; // D1 accepts at most 2 MB in one bound value
const MAX_PAGE_CHARS = 500_000;
// shortcut: past this size saving stops, so private projects keep room in the 500 MB free database; raise it on a paid plan
const MAX_DATABASE_BYTES = 400 * 1024 * 1024;
const TOMBSTONE_MS = 7 * 86_400_000;
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS server_rows(tbl TEXT NOT NULL, key TEXT NOT NULL, data TEXT, seq INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(tbl,key)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS server_rows_seq ON server_rows(seq)',
  'CREATE INDEX IF NOT EXISTS server_rows_deleted ON server_rows(updated_at) WHERE data IS NULL',
];
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function sameSecret(given, expected) {
  const [a, b] = await Promise.all([given, expected].map(async (text) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))));
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

/** GET ?after=<seq>: changed rows, oldest first. POST [[table, key, data | null], ...]: save rows; null deletes. */
export async function handleServerState(request, env) {
  const secret = env.MELODIFY_STATE_SECRET;
  if (!secret || secret.length < 32 || !(await sameSecret(request.headers.get('authorization') ?? '', `Bearer ${secret}`))) return json({ error: 'not_found' }, 404);
  const db = env.MELODIFY_DB;
  if (!db) return json({ error: 'storage_unavailable' }, 503);
  try {
    if (request.method === 'GET') {
      const after = Number(new URL(request.url).searchParams.get('after') ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) return json({ error: 'invalid_cursor' }, 400);
      if (after === 0) for (const sql of SCHEMA) await db.prepare(sql).bind().all();
      const { results } = await db.prepare(`SELECT tbl,key,data,seq FROM (
          SELECT tbl,key,data,seq,ROW_NUMBER() OVER (ORDER BY seq) AS n,SUM(LENGTH(COALESCE(data,''))) OVER (ORDER BY seq) AS size
          FROM (SELECT * FROM server_rows WHERE seq>? ORDER BY seq LIMIT 500)
        ) WHERE n=1 OR size<=? ORDER BY seq`).bind(after, MAX_PAGE_CHARS).all();
      return json({ rows: results });
    }
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const body = await request.text();
    if (new TextEncoder().encode(body).length > MAX_BODY) return json({ error: 'too_large' }, 413);
    const now = Date.now();
    const purge = await db.prepare('DELETE FROM server_rows WHERE data IS NULL AND updated_at<? AND seq<(SELECT MAX(seq) FROM server_rows)').bind(now - TOMBSTONE_MS).all();
    if ((purge.meta?.size_after ?? 0) > MAX_DATABASE_BYTES) return json({ error: 'storage_full' }, 507);
    await db.prepare(`INSERT INTO server_rows(tbl,key,data,seq,updated_at)
      SELECT json_extract(j.value,'$[0]'),json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]'),(SELECT COALESCE(MAX(seq),0) FROM server_rows)+1+j.key,?
      FROM json_each(?) AS j WHERE true
      ON CONFLICT(tbl,key) DO UPDATE SET data=excluded.data,seq=excluded.seq,updated_at=excluded.updated_at`).bind(now, body).all();
    return json({ ok: true });
  } catch {
    return json({ error: 'storage_unavailable' }, 503);
  }
}
