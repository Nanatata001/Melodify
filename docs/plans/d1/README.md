# Proposed D1 account and project migration

This directory is a design and executable schema experiment, not a deployment.
The live API continues using its current local SQLite and has no D1 adapter.
The Cloudflare database, bindings, migration and synchronization are not created.

## What is represented

`accounts` maps the verified Google subject to an internal owner; preserve the
existing `google_members` mapping, including MSU legacy owners, rather than
recomputing ownership from email. `account_sessions` stores only token digests
and expiry. `projects_v2` and `project_sections_v2` mirror the private project
and section snapshot model. The instrument field is in the mobile project
model, not the current `ProjectStore` table; a migration must obtain it from a
validated export or prompt the owner instead of guessing. Audio, uploads, jobs,
community publications, likes, suggestions, shares and analytics are **not**
included and must not be called durable after applying this schema.

## Adapter and authorization

Keep D1 behind an authenticated worker or server-side adapter. Do not publish a
general SQL endpoint or D1 API token. Verify Google ID tokens on the trusted
backend, create random session tokens and store only their digests. All project
queries must constrain owner to the authenticated session (including every
section lookup, update and deletion), and never trust an owner sent by the
client. Public snapshots need a separate allowlisted projection with no email,
audio or other private fields. Enforce existing validation, rate limits and
request size limits before binding values as SQL parameters.

Use atomic D1 batch/transactions for related writes and optimistic revision
checks for project updates. Verify D1 batch and foreign-key behavior remotely;
SQLite-only tests do not prove D1 concurrency or quota behavior. D1 row sizes
and statement limits apply; validate UTF-8 bytes at the boundary. SQLite JSON
validity checks alone do not validate musical note contents.

## Rollout

1. Inventory data and owners. Export existing SQLite data with owner mappings;
   obtain explicit user action to upload browser-local workspaces. Audio URIs,
   blob URLs and local-only files cannot be copied as working cloud links.
2. Provision a separate test D1 database and bind it to a staging worker. Keep
   production on SQLite while implementing a narrow authenticated adapter and
   source-to-target id mapping. Store only necessary fields and never log tokens.
3. Perform idempotent imports per owner; compare counts, checksums, section
   order and permissions. Report conflicts; do not silently overwrite existing
   D1 records. Test two users, rollback and backup restoration.
4. Implement client synchronization with revision conflict handling. Switching
   the API base by itself does not sync the current local device workspace.
5. Migrate sessions, shares and community separately with transactional tests;
   use separate retained audio object storage only when a user explicitly opts
   in. Configure the existing correction HMAC secret in a secret manager.
6. Cut over only after a verified backup and full end-to-end checks. Specify
   what happens to writes during the transition, and retain a tested rollback.

Account deletion must revoke all sessions and erase owned records, account
references in community features and opted-in audio according to a defined
policy. Test all paths; cascade on these four tables is not complete deletion.
Do not add user-tracking events until the product discloses their purpose and
retention and offers the promised controls. Aggregated statistics should avoid
direct identifiers, filenames, raw errors, note content and audio.

## Local check

From the repository root, run `python -m unittest discover -s docs/plans/d1 -p "test_*.py"`.
These tests exercise SQLite schema constraints, not real D1 or live APIs.

## Enable order and client behavior

Ownership follows `request.state.user_email` from the active session backend:
the legacy owner string under SQLite, `google:<subject>` for new owners created
by `D1Sessions.owner()`. Enabling cloud backup before the legacy mappings are in
`auth_members` and `MELODIFY_SESSION_BACKEND=d1` is live stores backups under the
old owner and orphans them after the switch. Required order:

1. Create the D1 database and apply the schemas.
2. Import legacy subject→owner mappings so owners stay identical.
3. Switch the session backend to d1 in staging; verify the owner is unchanged for
   a test account via `/api/auth/storage-identity`.
4. Verify REST batch atomicity.
5. Bind `MELODIFY_DB` to the Worker.
6. Only then set `MELODIFY_PRIVATE_PROJECTS_ENABLED` and
   `EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP`.

Account deletion still returns 503 under durable sessions and must cover D1
snapshots before production.

Project revival: `PUT revision=0` on a tombstoned project revives it (revision =
tombstone revision + 1). Quota is enforced; the records cap does not block
revival. Clients accept any valid revision when they sent 0.

Overwrite cloud: after a 409 the client offers a confirmed "overwrite cloud with
this device's copy" action. It GETs the current cloud revision (404 → 0) and then
does a normal compare-and-swap `PUT`; a concurrent change still yields 409. Web
keeps acknowledged revisions per tab in `sessionStorage`, so a closed tab makes a
normal backup return 409 and this path is needed.

Local project deletion does not delete the cloud copy; restore brings it back,
and the UI warns about this.
