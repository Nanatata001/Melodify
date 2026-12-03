# Experimental private project snapshot API

Not wired to an API route and not deployed. It is not ready for production.
Before integration, implement
`authenticate(request)` against the trusted server: return the stable server
owner (never the submitted email or owner), verify the bearer session or cookie,
and set `mutationAllowed` only after same-origin and session-digest checks for
cookie mutations. A session failure or upstream failure must fail closed. Do not
expose arbitrary SQL. Review authentication against the latest signed sessions.

`d1-session-auth.mjs` proxies authentication to Render's
`/api/auth/storage-identity`; that endpoint and D1 session selection are
integrated in this branch behind an explicit server flag, but neither is
deployed. The deployed branch still uses SQLite sessions. **Do not enable
project backup in production:** the private-project route has not been mounted,
so it currently cannot save or restore. A browser feature flag alone is not
sufficient. Import verified subject→legacy-owner mappings, validate D1 behavior,
complete account deletion and finish the end-to-end security review first.

Run `node --test tests/d1-projects.test.mjs tests/d1-session-auth.test.mjs`
(Node with `node:sqlite`). These SQLite tests do not establish D1 behavior or
distributed race handling. Test deployed
staging D1, concurrent CAS, outage behavior, quota failures, deletion and CSRF.

## Data mapping and limitations

The snapshot contract contains a Project and its ordered Sections, including
all Note fields, timing, beat-based practice loops and a=b=0 empty sections. It
rejects unknown fields rather than silently discarding them. The caller must
explicitly construct the snapshot; a raw local state object is not accepted.
Project share tokens and visibility, local audio paths/keys, audio retention
state, server job IDs, hashes and `pinned.fileName` are excluded intentionally.
The safe pinned retry settings (`capo`, `lai`, `tuning`, `separation`) are
accepted; on restore reconstruct `pinned.fileName = null`, `stored = false`,
and no audio URI. Existing shares and audio need separate migration and must not
be presented as backed up by this API. Because server job IDs are not portable,
retry/history integration needs a separate contract. The app branch includes
manual backup and restore controls, but cannot work until this route is wired.

`PUT` requires revision 0 for first create or the current positive revision to
update. Stale writes fail with 409. Delete is version-checked and blanks the
snapshot but retains an owner/id/revision tombstone, preventing a stale device
recreating the project with revision 0. Account deletion must also purge these
tombstones after all old sessions are invalidated. List pagination uses a
project ID cursor, up to 100 records per response; new records inserted before
the cursor may require another full traversal. Body bytes are limited to 512 KiB.
Snapshots have required project, section, timing and note fields checked before
saving. JSON is capped at 512 KiB per request and an owner's active snapshots at
5 MiB and 100 projects; up to 1,000 records including tombstones are permitted.
A D1 statement limits each owner to 20 authenticated mutation attempts per fixed
minute (including invalid bodies). A confirmed quota failure returns 507; stale
revisions return 409. Classification follows a separate read after the atomic
write, so a concurrent change can leave an ambiguous failure as 409.
This does not rate-limit GET, login, authentication failures, or attacks across
many accounts, and every permitted/rate-limited attempt still reads D1. Deploy
with network-level abuse protection and staging load tests before use; test
concurrent quotas against actual D1, not just SQLite. D1 row/write quotas remain
shared across all owners and the browser backup is intentionally disabled.

Music ranges include MIDI 0–127, tempo 20–300, positive note durations, valid
string numbers, section positions, and enabled loop boundaries within bars.
Older unusual local data can be rejected with 400 rather than silently altered;
the UI must surface that failure and preserve the original local project.

Restore/import and durable session code exist in this branch, but project route
integration, production migration, and real D1 testing remain. Audio retention,
complete account deletion, cleanup, and database backups still need implementation.
