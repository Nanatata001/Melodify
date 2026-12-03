# Experimental durable session registry

Integrated behind an explicit server environment flag in this branch, but not
deployed. Render still defaults to SQLite. `make_session_store` chooses the D1
adapter only with `MELODIFY_SESSION_BACKEND=d1`; absent or bad D1 config,
short signing secret, missing schema, network or D1 errors fail closed. Requires
`MELODIFY_D1_ACCOUNT_ID`, `MELODIFY_D1_DATABASE_ID`, and a narrowly scoped
server-only `MELODIFY_D1_TOKEN`. Never put the token in the app or GitHub.

Before wiring to production:

- The async authentication middleware offloads session lookups to a threadpool
  and handles `SessionRegistryUnavailable` as 503. Other session actions run in
  synchronous FastAPI handlers. A local concurrent-request test covers lookup;
  verify under realistic load and account and Google claim flows before rollout.
- Import verified subject→legacy-owner mappings before enabling; using a new
  owner for an existing MSU account would orphan access to its legacy data.
  Existing signed sessions are intentionally rejected until users sign in again.
- Validate actual D1 REST batch/response behavior, atomicity, consistency,
  timeout-after-commit and restricted token permissions against a staging DB.
  SQLite unit tests do not prove Cloudflare D1 behavior. REST batch atomicity
  has not been verified by these tests. A remote commit can outlive a timeout.
- Account deletion returns 503 in D1 mode until a recoverable, idempotent,
  multi-store deletion workflow exists. `revoke_owner` can disable the D1 member
  and sessions, but does not delete project/community/audio data. The disabled
  subject→owner mapping remains as a tombstone; define
  a privacy-compliant erasure/re-registration policy. Add expiry cleanup.
- Confirm direct Render URLs use the same D1-backed auth for every protected
  endpoint, not just Cloudflare proxy; otherwise revocation can be bypassed.
  Local middleware tests cover direct Render routes and disable raw Google ID and
  dev bearer credentials when D1 mode is selected; verify this on staging.
  Test login/logout/revocation/restart, concurrent account deletion and races,
  malformed signed tokens, expired sessions, D1 outages and rollback.
- Credentials, signed token contents, names, emails and SQL errors must never be
  logged. Account/profile data are not backed up by the session registry.
- Cloudflare documents the D1 REST API as best suited to administrative use
  because of global API rate limits. A remote query for each authenticated
  request may exhaust limits or add latency; design and test a dedicated private
  Worker binding before production use. See
  https://developers.cloudflare.com/d1/tutorials/build-an-api-to-access-d1/.
