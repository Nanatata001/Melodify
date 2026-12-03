# User data and storage plan

Status: proposed; no analytics collection or durable storage has been added.

Render Free currently holds server SQLite and files on an ephemeral filesystem.
Restart, deployment, or spin-down can erase server sessions, jobs and community
data. Device workspaces are local and are not synchronized between devices.

1. Move accounts, sessions, projects, published notes and community interactions
   to a durable database using an explicit storage adapter and migration; the
   current SQLite code cannot be migrated merely by setting a database URL.
   Preserve ownership checks, backups, export and deletion. Use object storage
   only for audio a user has chosen to keep, with a defined expiration policy.
2. Keep the account record small: a stable provider subject, email when required,
   optional display name and avatar, creation and last sign-in timestamps. Never
   store Google passwords or raw identity tokens in analytics.
3. Propose optional, disclosed analytics: daily counts for attempts, successes,
   failures by bounded error category, broad duration and processing-time buckets,
   platform and application version. Do not collect audio, note content, song
   names, raw error messages, IP addresses or direct identifiers for analytics.
4. Batch and aggregate; impose limits and deletion schedules. Initial proposal:
   raw diagnostic events no longer than 30 days, daily aggregates 90 days, then
   delete. Explain collection in the app and allow analytics opt-out. Implement
   deletion and test it before describing these periods as guarantees.
5. Validate with two accounts, browser and Android, service restarts, concurrent
   updates, account deletion and restoring backups. Review storage and request
   quotas against the actual provider before enabling collection.
