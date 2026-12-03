-- Proposed D1 schema only. Not wired to the API; do not deploy without an
-- authenticated adapter and migration plan. Use D1 bindings, never expose SQL.
CREATE TABLE IF NOT EXISTS accounts (
  owner TEXT PRIMARY KEY NOT NULL,
  google_subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  display_name TEXT,
  picture_url TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT NOT NULL
);

-- Store only a one-way digest of the opaque high-entropy session token.
CREATE TABLE IF NOT EXISTS account_sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_sessions_owner ON account_sessions(owner);
CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions(expires_at);

-- content_json is a private, validated project-section snapshot; source audio
-- is stored separately, not in this table. Client-provided owner is never used.
CREATE TABLE IF NOT EXISTS projects_v2 (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  instrument TEXT NOT NULL CHECK (instrument IN ('phin', 'guitar')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE INDEX IF NOT EXISTS projects_v2_owner_updated ON projects_v2(owner, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_sections_v2 (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects_v2(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  start_s REAL NOT NULL CHECK (start_s >= 0),
  end_s REAL NOT NULL CHECK (end_s > start_s AND end_s - start_s <= 600),
  speed REAL NOT NULL CHECK (speed BETWEEN 0.5 AND 1.25),
  loop_start_s REAL,
  loop_end_s REAL,
  content_json TEXT NOT NULL CHECK (json_valid(content_json) AND length(CAST(content_json AS BLOB)) <= 1000000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((loop_start_s IS NULL AND loop_end_s IS NULL) OR
    (loop_start_s IS NOT NULL AND loop_end_s IS NOT NULL AND loop_start_s >= 0 AND
     loop_end_s > loop_start_s AND loop_end_s <= end_s - start_s)),
  UNIQUE(project_id, position)
);
CREATE INDEX IF NOT EXISTS sections_v2_project ON project_sections_v2(project_id, position);
