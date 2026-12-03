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
