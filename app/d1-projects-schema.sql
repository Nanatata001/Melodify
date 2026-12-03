-- Experimental only. Bind to a staging D1 database and wire a verified identity
-- before enabling routes. Never expose a generic SQL endpoint.
CREATE TABLE IF NOT EXISTS private_project_snapshots (
  owner TEXT NOT NULL,
  project_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner, project_id)
);
CREATE INDEX IF NOT EXISTS private_project_snapshots_owner_updated
  ON private_project_snapshots(owner, updated_at DESC);

CREATE TABLE IF NOT EXISTS private_project_rate_limits (
  owner TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  writes INTEGER NOT NULL CHECK(writes > 0)
);

CREATE TABLE IF NOT EXISTS shared_links (
  token TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  instrument TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shared_links_owner_project
  ON shared_links(owner_id, project_id);
