-- Experimental; do not apply to production before migration and security review.
CREATE TABLE IF NOT EXISTS auth_members (
  subject TEXT NOT NULL PRIMARY KEY,
  owner TEXT NOT NULL UNIQUE,
  disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS auth_active_sessions (
  digest TEXT NOT NULL PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES auth_members(owner) ON DELETE CASCADE,
  expires REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_active_sessions_owner ON auth_active_sessions(owner);
CREATE INDEX IF NOT EXISTS auth_active_sessions_expiry ON auth_active_sessions(expires);
