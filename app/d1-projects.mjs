// Experimental module: the caller MUST verify the session server-side and
// return its stable owner. Never construct `identity` from client input.
const MAX_BODY = 512 * 1024;
const MAX_PROJECTS = 100;
const MAX_RECORDS = 1000; // Includes tombstones; never purge them silently.
const MAX_OWNER_BYTES = 5 * 1024 * 1024;
const MAX_WRITES_PER_MINUTE = 20;
const MAX_SHARED_LINKS = 200; // per account, revoked ones included
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const SHARE_TOKEN = /^[a-zA-Z0-9_-]{6,80}$/;
const FORBIDDEN = new Set(['owner', 'email', 'audioUri', 'audioKey', 'sha', 'serverJobId', 'fileName', 'share', 'token', 'credential']);
const PROJECT_KEYS = new Set(['id', 'name', 'instrument', 'songLen', 'sectionIds', 'updatedAt', 'cover']);
const SECTION_KEYS = new Set(['id', 'projectId', 'name', 'a', 'b', 'state', 'bpm', 'bars', 'notes', 'origNotes', 'practice', 'audioStart', 'demo', 'composed', 'doMidi', 'tuningKey', 'capo', 'scale', 'pinned']);
const NOTE_KEYS = new Set(['id', 'midi', 'beat', 'dur', 'tag', 'tagUnsure', 'unsure', 's', 'startMs', 'endMs', 'vib', 'guitarTechnique', 'vibUnsure', 'tagBy', 'scaleOk']);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const hasOnly = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(key => allowed.has(key));
const finite = n => typeof n === 'number' && Number.isFinite(n);
const opt = (value, validate) => value === undefined || validate(value);

function validNote(note, strings, bars) {
  return hasOnly(note, NOTE_KEYS) && [note.id, note.midi, note.beat, note.dur, note.s].every(finite) &&
    Number.isSafeInteger(note.id) && note.id > 0 && Number.isInteger(note.midi) && note.midi >= 0 && note.midi <= 127 &&
    note.beat >= 0 && note.beat <= 4000 && note.dur >= 0.0625 && note.dur <= 64 && note.beat + note.dur <= bars * 4 + 1e-6 &&
    Number.isInteger(note.s) && note.s >= 1 && note.s <= strings &&
    (note.tag === null || note.tag === 'h' || note.tag === 'p') && typeof note.unsure === 'boolean' && typeof note.tagUnsure === 'boolean' &&
    opt(note.startMs, n => finite(n) && n >= 0 && n <= 86400000) && opt(note.endMs, n => finite(n) && n >= 0 && n <= 86400000) &&
    (note.startMs === undefined || note.endMs === undefined || note.endMs >= note.startMs) && opt(note.vib, v => typeof v === 'boolean') &&
    opt(note.vibUnsure, v => typeof v === 'boolean') && opt(note.scaleOk, v => typeof v === 'boolean') &&
    opt(note.guitarTechnique, v => v === 'slide' || v === 'bend') && opt(note.tagBy, v => v === 'ai' || v === 'user');
}

function checkSafe(value, depth = 0) {
  if (depth > 12) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 10000 && value.every(v => checkSafe(v, depth + 1));
  if (typeof value !== 'object') return false;
  return Object.entries(value).every(([k, v]) => !FORBIDDEN.has(k) && checkSafe(v, depth + 1));
}

function validSnapshot(value, id) {
  const p = value?.project;
  if (!hasOnly(value, new Set(['project', 'sections'])) || !hasOnly(p, PROJECT_KEYS)) return false;
  if (!p || p.id !== id || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 120 || !['phin', 'guitar'].includes(p.instrument)) return false;
  if (!finite(p.songLen) || p.songLen < 0 || p.songLen > 86400 || !finite(p.updatedAt) || p.updatedAt < 0 || !Array.isArray(p.cover) || p.cover.length !== 2 || !p.cover.every(c => typeof c === 'string' && c.length <= 100)) return false;
  if (!Array.isArray(value.sections) || value.sections.length > 200 || !checkSafe(value)) return false;
  const ids = new Set();
  for (const section of value.sections) {
    if (!hasOnly(section, SECTION_KEYS) || !ID.test(section.id) || ids.has(section.id) || section.projectId !== id || typeof section.name !== 'string' || !section.name.trim() || section.name.length > 120) return false;
    if (!Number.isFinite(section.a) || !Number.isFinite(section.b) || section.a < 0 || section.b < section.a || section.b > 86400) return false;
    if (!['ok', 'edit', 'exp', 'none'].includes(section.state) || ![section.bpm, section.bars, section.audioStart].every(finite)) return false;
    if (section.bpm < 20 || section.bpm > 300 || !Number.isInteger(section.bars) || section.bars < 1 || section.bars > 1000 || section.audioStart < 0 || section.audioStart > 86400) return false;
    const validateNote = n => validNote(n, p.instrument === 'phin' ? 3 : 6, section.bars);
    if (!Array.isArray(section.notes) || !Array.isArray(section.origNotes) || !section.notes.every(validateNote) || !section.origNotes.every(validateNote)) return false;
    if (!hasOnly(section.practice, new Set(['speed', 'loop'])) || !hasOnly(section.practice.loop, new Set(['on', 'a', 'b'])) ||
      ![section.practice.speed, section.practice.loop.a, section.practice.loop.b].every(finite) || typeof section.practice.loop.on !== 'boolean') return false;
    if (section.practice.speed < 0.5 || section.practice.speed > 1.25 || section.practice.loop.a < 0 || section.practice.loop.b < section.practice.loop.a || section.practice.loop.b > 4000 ||
      (section.practice.loop.on && (section.practice.loop.b <= section.practice.loop.a || section.practice.loop.b > section.bars * 4))) return false;
    if (!opt(section.demo, v => typeof v === 'boolean') || !opt(section.composed, v => typeof v === 'boolean') || !opt(section.doMidi, finite) ||
      !opt(section.tuningKey, v => typeof v === 'string') || !opt(section.capo, finite) || !opt(section.scale, v => v === null || Array.isArray(v) && v.every(finite))) return false;
    if (section.pinned && !hasOnly(section.pinned, new Set(['capo', 'lai', 'tuning', 'separation']))) return false;
    if (section.pinned && (!opt(section.pinned.capo, finite) || typeof section.pinned.lai !== 'string' || typeof section.pinned.tuning !== 'string' || !['auto', 'off', 'on'].includes(section.pinned.separation))) return false;
    ids.add(section.id);
  }
  return Array.isArray(p.sectionIds) && p.sectionIds.length === ids.size && p.sectionIds.every((sid, i) => sid === value.sections[i].id);
}

async function readBody(request) {
  const length = request.headers.get('content-length');
  if (length && Number(length) > MAX_BODY) throw new RangeError('too large');
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); throw new RangeError('too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

// This second read classifies a failed atomic write for UX only. Other writers
// can race it, so ambiguous outcomes remain 409; it never authorizes a write.
async function failedWrite(db, owner, id, revision, bytes) {
  const row = await db.prepare('SELECT revision,deleted,LENGTH(CAST(snapshot AS BLOB)) AS bytes FROM private_project_snapshots WHERE owner=? AND project_id=?').bind(owner, id).first();
  // A revision-0 write against a tombstone is a revival, not a conflict.
  if (revision === 0 ? !!row && !row.deleted : !row || row.deleted || row.revision !== revision) return json({ error: 'conflict_or_not_found' }, 409);
  const totals = await db.prepare('SELECT COUNT(*) AS records,COALESCE(SUM(CASE WHEN deleted=0 THEN 1 ELSE 0 END),0) AS active,COALESCE(SUM(CASE WHEN deleted=0 THEN LENGTH(CAST(snapshot AS BLOB)) ELSE 0 END),0) AS bytes FROM private_project_snapshots WHERE owner=?').bind(owner).first();
  if (totals && ((revision === 0 && (totals.active >= MAX_PROJECTS || (!row && totals.records >= MAX_RECORDS))) ||
    totals.bytes - (row && !row.deleted ? row.bytes : 0) + bytes > MAX_OWNER_BYTES)) return json({ error: 'quota_exceeded' }, 507);
  return json({ error: 'conflict_or_not_found' }, 409);
}

/**
 * Routes: GET /api/private-projects, GET/PUT/DELETE /api/private-projects/:id.
 * authenticate(req) MUST return null or {owner, mutationAllowed}; it must
 * obtain owner from a verified server session and verify CSRF for cookie writes.
 * revision=0 creates a snapshot (or revives a tombstoned one); a positive revision is compare-and-swap.
 */
export async function handlePrivateProjects(request, db, authenticate) {
  const url = new URL(request.url);
  const match = /^\/api\/private-projects(?:\/([a-zA-Z0-9_-]{1,80}))?\/?$/.exec(url.pathname);
  if (!match) return json({ error: 'not_found' }, 404);
  const method = request.method;
  if (!['GET', 'PUT', 'DELETE'].includes(method)) return json({ error: 'method_not_allowed' }, 405);
  let identity;
  try { identity = await authenticate(request); }
  catch { return json({ error: 'authentication_unavailable' }, 503); }
  if (!identity || typeof identity.owner !== 'string' || !identity.owner || identity.owner.length > 256) return json({ error: 'unauthorized' }, 401);
  if (method !== 'GET' && identity.mutationAllowed !== true) return json({ error: 'forbidden' }, 403);
  const id = match[1];
  if (!id && method !== 'GET') return json({ error: 'not_found' }, 404);
  if (!id) {
    const after = url.searchParams.get('after') ?? '';
    if (after && !ID.test(after)) return json({ error: 'invalid_cursor' }, 400);
    const result = await db.prepare('SELECT project_id, revision, updated_at FROM private_project_snapshots WHERE owner=? AND deleted=0 AND project_id>? ORDER BY project_id LIMIT 101').bind(identity.owner, after).all();
    const projects = result.results.slice(0, 100);
    return json({ projects, nextCursor: result.results.length > 100 ? projects[projects.length - 1].project_id : null });
  }
  if (method === 'GET') {
    const row = await db.prepare('SELECT snapshot, revision, updated_at FROM private_project_snapshots WHERE owner=? AND project_id=? AND deleted=0').bind(identity.owner, id).first();
    return row ? json({ snapshot: JSON.parse(row.snapshot), revision: row.revision, updatedAt: row.updated_at }) : json({ error: 'not_found' }, 404);
  }
  // One atomic SQLite statement decides and increments the per-account window.
  // Invalid mutations count too. Request authentication runs before this point.
  const window = Math.floor(Date.now() / 60000);
  const permit = await db.prepare('INSERT INTO private_project_rate_limits(owner,window_start,writes) VALUES(?,?,1) ON CONFLICT(owner) DO UPDATE SET writes=CASE WHEN window_start=excluded.window_start THEN writes+1 ELSE 1 END,window_start=excluded.window_start WHERE window_start<>excluded.window_start OR writes<? RETURNING writes').bind(identity.owner, window, MAX_WRITES_PER_MINUTE).first();
  if (!permit) return json({ error: 'rate_limited' }, 429);
  let body;
  try {
    body = JSON.parse(await readBody(request));
  } catch (e) { return json({ error: e instanceof RangeError ? 'too_large' : 'invalid_json' }, e instanceof RangeError ? 413 : 400); }
  if (!Number.isSafeInteger(body?.revision) || body.revision < 0) return json({ error: 'invalid_revision' }, 400);
  if (method === 'DELETE') {
    if (body.revision < 1) return json({ error: 'invalid_revision' }, 400);
    const row = await db.prepare("UPDATE private_project_snapshots SET snapshot='{}',deleted=1,revision=revision+1,updated_at=? WHERE owner=? AND project_id=? AND revision=? AND deleted=0 RETURNING revision").bind(Date.now(), identity.owner, id, body.revision).first();
    return row ? json({ deleted: true }) : json({ error: 'conflict_or_not_found' }, 409);
  }
  if (!validSnapshot(body.snapshot, id)) return json({ error: 'invalid_snapshot' }, 400);
  const snapshot = JSON.stringify(body.snapshot);
  const now = Date.now();
  let row;
  if (body.revision === 0) {
    // Revival (existing tombstone) adds no row, so the records cap only gates brand-new inserts.
    // SQLite evaluates the SELECT's WHERE before conflict handling, hence the EXISTS escape.
    row = await db.prepare('INSERT INTO private_project_snapshots(owner,project_id,revision,snapshot,updated_at) SELECT ?,?,1,?,? WHERE (SELECT COUNT(*) FROM private_project_snapshots WHERE owner=? AND deleted=0)<? AND ((SELECT COUNT(*) FROM private_project_snapshots WHERE owner=?)<? OR EXISTS(SELECT 1 FROM private_project_snapshots WHERE owner=? AND project_id=? AND deleted=1)) AND (SELECT COALESCE(SUM(LENGTH(CAST(snapshot AS BLOB))),0) FROM private_project_snapshots WHERE owner=? AND deleted=0)+?<=? ON CONFLICT(owner,project_id) DO UPDATE SET snapshot=excluded.snapshot,deleted=0,revision=private_project_snapshots.revision+1,updated_at=excluded.updated_at WHERE private_project_snapshots.deleted=1 RETURNING revision,updated_at').bind(identity.owner, id, snapshot, now, identity.owner, MAX_PROJECTS, identity.owner, MAX_RECORDS, identity.owner, id, identity.owner, new TextEncoder().encode(snapshot).length, MAX_OWNER_BYTES).first();
  } else {
    row = await db.prepare('UPDATE private_project_snapshots SET snapshot=?,revision=revision+1,updated_at=? WHERE owner=? AND project_id=? AND revision=? AND deleted=0 AND (SELECT COALESCE(SUM(LENGTH(CAST(snapshot AS BLOB))),0) FROM private_project_snapshots WHERE owner=? AND deleted=0)-LENGTH(CAST(snapshot AS BLOB))+?<=? RETURNING revision,updated_at').bind(snapshot, now, identity.owner, id, body.revision, identity.owner, new TextEncoder().encode(snapshot).length, MAX_OWNER_BYTES).first();
  }
  return row ? json({ revision: row.revision, updatedAt: row.updated_at }) : failedWrite(db, identity.owner, id, body.revision, new TextEncoder().encode(snapshot).length);
}

function generateShareToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function authenticateRequest(request, authenticate) {
  let identity;
  try { identity = await authenticate(request); }
  catch { return { error: json({ error: 'authentication_unavailable' }, 503) }; }
  if (!identity || typeof identity.owner !== 'string' || !identity.owner || identity.owner.length > 256) {
    return { error: json({ error: 'unauthorized' }, 401) };
  }
  if (identity.mutationAllowed !== true) return { error: json({ error: 'forbidden' }, 403) };
  return { identity };
}

/**
 * Routes:
 * - GET /api/shared-links/:token (public)
 * - POST /api/shared-links (authenticated)
 * - DELETE /api/shared-links/:token (authenticated, owner-only)
 */
export async function handleSharedLinks(request, db, authenticate) {
  const url = new URL(request.url);
  const match = /^\/api\/shared-links(?:\/([a-zA-Z0-9_-]{1,80}))?\/?$/.exec(url.pathname);
  if (!match) return json({ error: 'not_found' }, 404);
  const method = request.method;
  if (!['GET', 'POST', 'DELETE'].includes(method)) return json({ error: 'method_not_allowed' }, 405);
  const urlToken = match[1];

  if (method === 'GET') {
    if (!urlToken) return json({ error: 'not_found' }, 404);
    const row = await db.prepare(
      'SELECT token, project_id, title, instrument, snapshot_json, revoked, created_at FROM shared_links WHERE token=?',
    ).bind(urlToken).first();
    if (!row) return json({ error: 'not_found' }, 404);
    if (row.revoked !== 0) return json({ error: 'revoked' }, 410);
    return json({
      token: row.token,
      project_id: row.project_id,
      title: row.title,
      instrument: row.instrument,
      snapshot: JSON.parse(row.snapshot_json),
      created_at: row.created_at,
    });
  }

  const authResult = await authenticateRequest(request, authenticate);
  if (authResult.error) return authResult.error;
  const { identity } = authResult;

  if (method === 'DELETE') {
    if (!urlToken) return json({ error: 'not_found' }, 404);
    const existing = await db.prepare('SELECT token, owner_id, revoked FROM shared_links WHERE token=?').bind(urlToken).first();
    if (!existing) return json({ error: 'not_found' }, 404);
    if (existing.owner_id !== identity.owner) return json({ error: 'forbidden' }, 403);
    const now = new Date().toISOString();
    const row = await db.prepare(
      'UPDATE shared_links SET revoked=1, updated_at=? WHERE token=? AND owner_id=? RETURNING token',
    ).bind(now, urlToken, identity.owner).first();
    return row ? json({ ok: true, token: row.token }) : json({ error: 'not_found' }, 404);
  }

  // POST /api/shared-links
  if (urlToken) return json({ error: 'not_found' }, 404);
  let body;
  try {
    body = JSON.parse(await readBody(request));
  } catch (e) {
    return json({ error: e instanceof RangeError ? 'too_large' : 'invalid_json' }, e instanceof RangeError ? 413 : 400);
  }
  if (typeof body?.project_id !== 'string' || !ID.test(body.project_id)) return json({ error: 'invalid_project_id' }, 400);
  if (typeof body?.title !== 'string' || !body.title.trim() || body.title.length > 120) return json({ error: 'invalid_title' }, 400);
  if (typeof body?.instrument !== 'string' || !body.instrument.trim() || body.instrument.length > 40) return json({ error: 'invalid_instrument' }, 400);
  if (!body?.snapshot || typeof body.snapshot !== 'object' || Array.isArray(body.snapshot) || !checkSafe(body.snapshot)) {
    return json({ error: 'invalid_snapshot' }, 400);
  }
  const snapshotJson = JSON.stringify(body.snapshot);
  if (new TextEncoder().encode(snapshotJson).length > MAX_BODY) return json({ error: 'too_large' }, 413);

  const requestedToken = body.token;
  if (requestedToken !== undefined && requestedToken !== null) {
    if (typeof requestedToken !== 'string' || !SHARE_TOKEN.test(requestedToken)) {
      return json({ error: 'invalid_token' }, 400);
    }
  }

  const title = body.title.trim();
  const instrument = body.instrument.trim();
  const now = new Date().toISOString();

  const linksFull = async () => (await db.prepare('SELECT COUNT(*) AS n FROM shared_links WHERE owner_id=?').bind(identity.owner).first()).n >= MAX_SHARED_LINKS;
  if (requestedToken) {
    const existing = await db.prepare('SELECT token, owner_id, revoked, created_at FROM shared_links WHERE token=?').bind(requestedToken).first();
    if (existing) {
      if (existing.owner_id !== identity.owner) return json({ error: 'forbidden' }, 403);
      if (existing.revoked !== 0) return json({ error: 'revoked' }, 410);
      const updated = await db.prepare(
        'UPDATE shared_links SET project_id=?, title=?, instrument=?, snapshot_json=?, updated_at=? WHERE token=? AND owner_id=? AND revoked=0 RETURNING token, project_id, created_at',
      ).bind(body.project_id, title, instrument, snapshotJson, now, requestedToken, identity.owner).first();
      return json({ token: updated.token, url: `/s/${updated.token}`, project_id: updated.project_id, created_at: updated.created_at }, 200);
    }
    if (await linksFull()) return json({ error: 'quota_exceeded' }, 409);
    const inserted = await db.prepare(
      'INSERT INTO shared_links(token, owner_id, project_id, title, instrument, snapshot_json, revoked, created_at, updated_at) VALUES(?,?,?,?,?,?,0,?,?) RETURNING token, project_id, created_at',
    ).bind(requestedToken, identity.owner, body.project_id, title, instrument, snapshotJson, now, now).first();
    return json({ token: inserted.token, url: `/s/${inserted.token}`, project_id: inserted.project_id, created_at: inserted.created_at }, 201);
  }

  const active = await db.prepare(
    'SELECT token, created_at FROM shared_links WHERE owner_id=? AND project_id=? AND revoked=0 ORDER BY created_at DESC LIMIT 1',
  ).bind(identity.owner, body.project_id).first();
  if (active) {
    const updated = await db.prepare(
      'UPDATE shared_links SET title=?, instrument=?, snapshot_json=?, updated_at=? WHERE token=? AND owner_id=? AND revoked=0 RETURNING token, project_id, created_at',
    ).bind(title, instrument, snapshotJson, now, active.token, identity.owner).first();
    return json({ token: updated.token, url: `/s/${updated.token}`, project_id: updated.project_id, created_at: updated.created_at }, 200);
  }

  if (await linksFull()) return json({ error: 'quota_exceeded' }, 409);
  const token = generateShareToken();
  const inserted = await db.prepare(
    'INSERT INTO shared_links(token, owner_id, project_id, title, instrument, snapshot_json, revoked, created_at, updated_at) VALUES(?,?,?,?,?,?,0,?,?) RETURNING token, project_id, created_at',
  ).bind(token, identity.owner, body.project_id, title, instrument, snapshotJson, now, now).first();
  return json({ token: inserted.token, url: `/s/${inserted.token}`, project_id: inserted.project_id, created_at: inserted.created_at }, 201);
}

/** Delete all D1 records belonging to an account owner. */
export async function deleteAccountFromD1(db, owner) {
  if (!db || typeof owner !== 'string' || !owner) return;
  await db.prepare('DELETE FROM shared_links WHERE owner_id=?').bind(owner).all();
  await db.prepare('DELETE FROM private_project_snapshots WHERE owner=?').bind(owner).all();
  await db.prepare('DELETE FROM private_project_rate_limits WHERE owner=?').bind(owner).all();
}
