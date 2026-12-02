# Melodify Android release requirements

Updated 2026-12-02. The release target is the Expo React Native app on Android only. iOS, the legacy web app, and PWA behavior are outside this release. “Implemented locally” means code exists in this checkout; it does not mean an Android build, deployed backend, or device verification has passed.

## Current disposition

| Area | Implemented locally | Still required before pilot/release |
|---|---|---|
| Android app | Expo app, Android package ID, audio capture, file selection, score editing, practice controls, and Android Google sign-in integration exist under `app/`. | Create an installable Android build, install it on a clean phone/emulator, and verify permissions, audio, deep links, and update behavior. |
| Server authentication | Google ID-token verification, verified-email/audience checks, domain restriction, optional demo allowlist, and owner-scoped APIs exist in `worker/melodify/server.py`. | Configure production Google OAuth clients and HTTPS origins. Decide whether sign-in stays `msu.ac.th`-only or accepts all verified Google accounts with `MELODIFY_ALLOWED_DOMAIN=*`; exercise both allowed and rejected identities in staging. |
| Projects and sharing | Private projects, unlisted links, owner-scoped project APIs, and public note-only community publications are implemented locally. | Test cross-account authorization, publish/unpublish, shared-link open/copy/revoke, and verify no audio or account email appears in a public response. |
| Community | Public discovery, likes, note-positioned correction suggestions, owner accept/reject, revision snapshots, and participation ranks are implemented locally. Free-form public comments and teacher accreditation are out of scope. | Add API/UI regression coverage; verify two-account flow in staging; decide minimum abuse reporting/rate-limit policy before opening to a broad audience. Ranks describe accepted contributions, not note accuracy. |
| YouTube | The RN screen validates common YouTube link formats and explains file/recording alternatives. It does not fetch or transcribe YouTube audio. | Verify Android copy/paste and fallback UX. Direct transcription remains out of scope unless an authorized audio source and compliant implementation are established. |
| Privacy and retention | Processing consent, optional audio retention, server expiry/deletion, and public note-only snapshots exist locally. | Publish a plain-language privacy/retention notice. Verify deletion for queued, running, and completed jobs, community unpublish, backups, and hosting logs on the selected host. |
| AI accuracy | Development metrics and an evaluation runner exist. | Complete the independent held-out accuracy gate; current development F1 is not release evidence. Do not claim the 85% target until the independent set is complete and passes. |
| Accessibility | RN controls include semantic labels and selected states in several flows. | Complete Android TalkBack, touch-target, contrast, font scaling, focus, and Thai announcement checks on device. |

## Acceptance checklist

### Android build and device validation

- [ ] Configure an Android build profile and produce an installable APK/AAB using the documented EAS or local build path. Keep signing credentials outside the repository.
- [ ] Install on at least one physical Android phone and one emulator (if available); record Android version/device and app build ID.
- [ ] On device, check Google sign-in, sign-out, file picker, microphone permission grant/denial, supported audio/video playback, transcription upload/progress, editing, save/reopen, export, and recovery after app restart or network loss.
- [ ] Check notification/status-bar/safe-area behavior, back gesture, keyboard overlap, small and large screens, font scaling, and app update/reinstall behavior.
- [ ] Verify Android deep links for shared/public projects open the expected screen, including when the app is closed and when the viewer is signed out.
- [ ] Use Playwright at phone-sized viewports for repeatable RN-web/Expo-web layout and navigation checks. Treat these as browser checks only; they do not replace native Android build/device checks.

### Practice flow

- [ ] From a score, tap the first and last notes to set a loop range; verify invalid/one-note selections have clear feedback.
- [ ] Verify playback, pitch-preserving slowdown, playhead/note highlight, loop on/off, previous/next range, section navigation, and saved speed/range after leaving and reopening.
- [ ] Confirm the practice controls remain visible and usable at narrow Android widths and with TalkBack enabled; no essential control requires dragging alone.

### Public community and authorization

- [ ] With account A, edit a score, confirm rights, publish, and verify the public page contains score/required practice metadata but no source audio or account email.
- [ ] As signed-out account B, discover and view the public score. Sign in as B to like and submit a correction tied to a section/note.
- [ ] Confirm the proposal does not change the publication until A accepts it; rejection leaves the score unchanged; acceptance saves the previous revision and updates the participation rank for B.
- [ ] Verify A can unpublish and update the publication; B cannot review A’s suggestions or mutate A’s project. Test stale suggestions and duplicate likes.
- [ ] Test missing, malformed, expired, wrong-audience, unverified-email, and disallowed-domain tokens against staging. Confirm client-provided email/name never determines ownership.
- [ ] Verify public browse works anonymously while publish, like, profile, and suggestion mutations require server-verified authentication.
- [ ] Set and verify community API rate limits and a contact/report path before inviting an unrestricted public audience.

### Privacy, consent, retention, and operations

- [ ] Before upload, explain purpose, what audio bytes are sent, where processing occurs, who can access them, retention, and deletion. Keep processing consent distinct from the optional audio-storage choice.
- [ ] Verify server rejection of missing/false consent and invalid consent version/time. Update the consent version when disclosure changes materially.
- [ ] Validate retention and audio cleanup across normal completion, failure, server restart, and expiry. Record host backup/log retention separately from application retention.
- [ ] Test job/account deletion for completed, queued, and running jobs; document how records, corrections, uploads, derived audio, backups, and logs expire.
- [ ] Ensure community SQLite storage is on durable protected storage with backup/restore instructions; verify unpublish and deletion survive restart as intended.
- [ ] Configure HTTPS, exact CORS origins, OAuth origins/audiences, upload/queue/rate limits, disk permissions, monitoring, and an incident/deletion owner before opening a pilot endpoint.
- [ ] Confirm health endpoints reveal no identity, upload, or configuration secrets, and public API responses never contain owner email or audio paths.

### Accuracy and accessibility

- [ ] Complete the independent held-out set for the 85% accuracy target and publish the evaluation result with dataset scope and limitations.
- [ ] Run Android TalkBack through sign-in, source selection, practice, score edit, publish, likes, and correction submission/review.
- [ ] Verify labels, focus order, live errors/progress, Thai speech output, contrast, large text, touch targets, and no action available only by drag or gesture.

## Release decision

The code includes the core Android React Native and public community flows locally. Release remains gated on an installable Android build, on-device and two-account staging evidence, OAuth/deployment configuration, privacy/retention verification, and the held-out accuracy decision. Playwright phone viewport results are useful layout evidence, but are not native Android evidence.
