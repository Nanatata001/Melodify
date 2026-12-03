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
deployed. The deployed branch still uses SQLite sessions. The private-project
route is wired to the Cloudflare Worker in this branch, but Wrangler has no D1
binding configured and the route defaults closed; it returns 503 until both a
binding named `MELODIFY_DB` and `MELODIFY_PRIVATE_PROJECTS_ENABLED=true` are
configured. The app controls also default off. **Do not enable project backup
in production yet:** applying the schema, importing verified
subject→legacy-owner mappings, validating real D1 behavior, completing account
deletion and finishing the end-to-end security review are still required.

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

## Required enable order (blocker)

The storage owner is `request.state.user_email` from the active session backend
(returned by `/api/auth/storage-identity`). With the SQLite backend that is the
legacy owner string; `D1Sessions.owner()` creates new owners as
`google:<subject>`. If cloud backup
(`EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP` / `MELODIFY_PRIVATE_PROJECTS_ENABLED`) is
enabled before the legacy owner mappings are imported into `auth_members` and
`MELODIFY_SESSION_BACKEND=d1` is live, backups are stored under the old owner and
become orphaned after the switch. Follow this order:

1. Create the D1 database and apply the schemas.
2. Import the legacy subject→owner mappings into `auth_members` so owners stay
   identical.
3. Switch `MELODIFY_SESSION_BACKEND=d1` in staging and verify that
   `/api/auth/storage-identity` returns the same owner for a test account.
4. Verify REST batch atomicity against real D1.
5. Bind `MELODIFY_DB` to the Worker.
6. Only then set `MELODIFY_PRIVATE_PROJECTS_ENABLED=true` and
   `EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP`.

Account deletion still returns 503 under durable sessions. It must cover D1
snapshots and tombstones before production.

## Revival of deleted projects

`PUT` with `revision=0` on a tombstoned (deleted) project revives it: the new
revision is the tombstone revision + 1. Quota is still enforced; the records cap
does not block revival, since the tombstone already occupies the record. Clients
accept any valid revision in the response when they sent 0.

## Overwrite cloud with this device's copy

An explicit "overwrite cloud with this device's copy" action is shown only after
a 409 conflict and requires user confirmation. It GETs the current cloud revision
(404 means 0), then performs a normal compare-and-swap `PUT` with that revision;
a concurrent change still yields 409. This path exists because the web client
stores acknowledged revisions per tab in `sessionStorage`: after the tab is
closed, a normal backup sends a stale revision and returns 409, so the user needs
a way to resolve it.

## Local deletion and the cloud copy

Deleting a project locally does not delete the cloud copy, so a later restore
brings it back. The UI warns about this.
