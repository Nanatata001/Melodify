# Melodify pilot release plan

Updated 2026-11-26.

## Status (2026-11-26)

| Work | Status |
|---|---|
| Mix detector, queue API, auth/consent/retention, account-scoped history/deletion, web onboarding/export, project sections, unlisted share links, guest view, copy-to-account, per-section practice settings, manual score, offline queue | Implemented locally |
| Python tests | 101 passed |
| Web tests | 106 passed (14 files) |
| Production web build | Passed; device model excluded from `dist` |
| Mix detector benchmark | 74/74 on the current benchmark set; thresholds remain provisional |
| Cloud deployment and real Google sign-in | Waiting for OAuth client ID and hosting account setup |
| Real Android/iPhone checks and user rehearsal | Not yet run |
| Accuracy release gate | Still open: dev F1 84.3%, target 85%, held-out test set incomplete |

## Week 1: server-backed pilot foundation

1. **Finish the mix detector.** Review `mixcheck.py` and `mixbench.py`, make the benchmark handle missing or malformed inputs safely, and keep thresholds clearly marked provisional.
2. **Connect the server queue.** Accept a job, report its position and current step, run the detector and transcription in the configured worker, and return the existing job/result format when complete. Keep the current synchronous endpoint during the transition.
3. **Connect the web app.** Configure the API base URL at build time, send only the selected audio segment, submit to the queue, show progress and errors, then load the result into the existing editor and history flow.
4. **Review the code changes.** Check the combined diff and API compatibility. Tests and browser checks remain outstanding until explicitly requested.

## Week 2: participant-ready experience (2026-11-30–2026-12-06)

5. **Authentication, consent, and retention.** Add Google sign-in/domain checks, consent capture, and enforce audio retention settings. Priority emails and demo-only mode must use verified identities; client-supplied email is not trusted.
6. **Correction export.** Add “ส่งการแก้ให้ทีม” as a JSON download with selected audio, raw transcription, corrected notes, and edit operations.
7. **Participant feedback and onboarding.** Add the team's Google Form link and first-use Thai instructions (solo phin, any range up to 10 minutes with shorter ranges finishing faster, how to correct notes).
8. **History and mobile layout.** Avoid duplicate history rows when repeating a transcription and check for overflow on phone screens.
9. **Deploy the API and web build.** Choose the hosting accounts, configure secrets/CORS/API URL, deploy, and confirm the static build does not expose server-only model assets.

## Week 3: rehearsal and release freeze (2026-12-07–2026-12-13)

10. **Rehearse with 2–3 new users.** Observe without helping, then fix the points where they get stuck.
11. **Mobile pilot checks.** Measure transcription time on Android and iPhone; verify Safari m4a/mp4, recording, and install behavior.
12. **Freeze on 2026-12-13.** After the freeze, fix only defects that prevent use. Keep 2026-12-14 as a reserve day.
13. **Prepare the session kit.** QR code, team-recorded example clips, one-page instructions, and a computer for the band-separation demonstration.

## Pilot and follow-up

Record completion rate, time to first score, teacher-corrected accuracy, and app hangs. After the session, summarize the results for the next review and use consented correction exports to improve the system.

## Release gate

Do not publish a public pilot endpoint until authentication, consent, retention, CORS, and upload limits have been reviewed. Keep the phin accuracy result labeled as a dev-set result (84.3% F1); it has not met the 85% target and there is no complete held-out test set yet. The user still needs to create the hosting account and feedback form, choose/confirm held-out clips, and schedule the rehearsal participants.
