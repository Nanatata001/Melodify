# Melodify data collection plan

This plan separates data needed to make the app work from optional product
analytics. It is not a notice of current collection: analytics are not enabled
by this document.

## Data needed to provide the service

| Data | Purpose | Storage | Default retention |
| --- | --- | --- | --- |
| Google subject, internal owner ID, verified email | Sign-in, account recovery and ownership | D1 | Until account deletion; keep only a non-identifying deletion tombstone if required for abuse prevention |
| Display name and avatar URL | Show account identity | D1 only if needed; avatar may be fetched from Google | Optional; clear on request |
| Project title, instrument, song length, sections, notes, practice settings | User's saved work and explicit cross-device backup | D1 only after the user presses Backup; no audio or share secret | Until user deletes project/account |
| Audio bytes, temporary stems and transcription inputs | Process a transcription | Render temporary storage | Delete after job/short retry window unless the user explicitly asks to retain audio |
| Job status, stage, model version, elapsed time, audio duration bucket, failure code | Return job state and diagnose failures | Operational job store; aggregate counts for reporting | Delete raw job records with history/account; retain only anonymous daily aggregates |
| Public profile, published project, likes and correction suggestions | Community features the user explicitly chooses | Community store | Until unpublish/delete under the community policy |

Email is personal data; use it only where identity, account messaging or
ownership requires it. Never use email, file names, audio fingerprints, note
content, raw errors, IP address, or precise location as analytics dimensions.

## Optional product analytics

Do not collect a clickstream. If product analytics is enabled after adding an
in-app explanation and control, record only these milestones:

- `transcription_started`, `transcription_completed`, `transcription_failed`
- `project_backup_completed`, `project_restore_completed`
- `community_published`, `correction_suggested`, `correction_accepted`
- `practice_started`, `practice_completed`

Each event has a schema version, UTC day, event name, app version, platform,
coarse duration/size bucket and outcome code. Use a random account key that is
not the Google subject or email. Do not include project/note IDs or content.
Store detailed events for at most 30 days, then roll them into daily aggregate
counts (event, app version, platform, outcome) and delete the detailed rows.
Keep aggregates only while they remain non-identifying. Provide an analytics
off switch and erase raw events when an account is deleted.

## Cost and abuse limits

- Write at meaningful milestones only; do not log player position, every note,
  waveform samples, polling, or each screen render.
- Batch at most one event per completed action and drop optional analytics when
  the service is offline or the account has disabled it. Never retry forever.
- Enforce per-account and global event limits, payload size limits, and a
  bounded retention cleanup job. Aggregate before long-term storage.
- Keep operational error codes from a fixed allowlist; strip stack traces,
  request bodies, headers, tokens, and provider responses.
- Expose backup, export and delete controls separately from optional analytics.
  Cloud backup is manual and does not upload local audio or public links.

## Required rollout gates

1. Add a user-facing purpose/retention explanation and the controls above.
2. Keep optional analytics disabled until that UI and deletion path ship.
3. Verify D1 limits and storage estimates with representative traffic; do not
   enable a paid Cloudflare feature without a separate cost decision.
4. Test account deletion across D1, Render SQLite, temporary audio, community,
   shares, and raw analytics. Until a resumable erase path is verified, report
   deletion as unavailable rather than claiming it succeeded.
