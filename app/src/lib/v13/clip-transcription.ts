import type { ProjectWithCorrectionHistory } from '@/components/v13/score/editor-items';
import type { PitchContourEvent } from '@/lib/api';
import { hasToken } from '@/lib/api';
import { showAlert } from '@/lib/dialog-queue';
import { buildDemucsStemLayer, pollTranscription, submitClipJob, type TranscribeClipResult } from '@/lib/v13/backend-bridge';
import { friendlyError, isJobLost } from '@/lib/v13/friendly-error';
import { translate } from '@/lib/v13/i18n';
import {
  getPendingTranscriptions,
  keepRemoteMedia,
  setPendingTranscription,
  type PendingTranscription,
} from '@/lib/v13/storage';
import { applySmartFingering } from '@/lib/v13/score-bridge';
import { addV13Layer, createV13Project, getActiveV13Project, getV13State, updateActiveV13Project } from '@/state/v13-store';

/** Put a finished transcription into its project; false when that project is no longer open. */
export async function applyClipTranscription(
  job: PendingTranscription,
  res: TranscribeClipResult,
  rawEvents: PitchContourEvent[] | undefined,
): Promise<boolean> {
  const lang = getV13State().prefs.lang;
  const stemLayer = res.separatedAudioUrl
    ? buildDemucsStemLayer(
      `${translate(lang, job.instrument === 'guitar' ? 'separatedGuitar' : 'separatedPhin')} (Demucs)`,
      res.separatedAudioUrl,
      job.clipDuration || 30,
      1,
    )
    : null;
  const stemClip = stemLayer?.clips[0];
  if (stemClip?.uri && stemClip.mediaId) stemClip.uri = await keepRemoteMedia(stemClip.uri, stemClip.mediaId);

  const active = getActiveV13Project();
  if (active?.id !== job.projectId) return false;
  const tuning = job.tuning || active.tuning;
  const capo = job.instrument === 'guitar' ? job.capo ?? active.capo ?? 0 : 0;
  // The result lands already fingered; a repeat of this job's own result is skipped.
  const compositionItems = applySmartFingering(res.items, {
    instrument: job.instrument, tuning, capo, bpm: res.bpm, preference: job.fingeringPref ?? getV13State().prefs.fingeringPref,
  });
  const fields = {
    bpm: res.bpm,
    instrument: job.instrument,
    tuning,
    capo,
    strings: job.instrument === 'guitar' ? 6 : 3,
    lastJobId: res.jobId,
    // The local file first: the server copy needs a signed-in owner and expires after 180 days.
    sourceAudioUri: job.clipUri || res.sourceAudioUrl || active.sourceAudioUri,
    separatedAudioUri: stemClip?.uri ?? active.separatedAudioUri,
    compositionItems,
    rawEvents,
  };
  if (active.lastJobId === res.jobId && active.compositionItems.length) return true;
  // Edited (before or since the job started): keep the user's score and open the result as a new project instead.
  if (active.scoreEdited || (job.scoreRevision !== undefined && (active.scoreRevision ?? 0) !== job.scoreRevision)) {
    createV13Project({ ...fields, title: `${active.title} (2)`, musicalKey: active.musicalKey, lai: active.lai });
  } else {
    updateActiveV13Project((p): ProjectWithCorrectionHistory => ({ ...p, ...fields, editOps: [] }), { transcription: true });
  }
  if (stemLayer) addV13Layer(stemLayer);
  return true;
}

const resuming = new Set<string>();

/** Finish jobs that were still queued when the app was closed or reloaded. */
export function resumePendingTranscriptions(): void {
  if (!hasToken()) return;
  const shown = new Set(getV13State().projects.map((p) => p.id));
  for (const job of getPendingTranscriptions()) {
    // Another account's job (its projects are set aside) waits until that account is back on screen.
    if (resuming.has(job.queueId) || !shown.has(job.projectId)) continue;
    resuming.add(job.queueId);
    void resumeOne(job).finally(() => resuming.delete(job.queueId));
  }
}

/** The server forgot the job: send the same clip and settings again and move the record to the new id. */
async function resubmit(
  job: PendingTranscription,
  onStatus: Parameters<typeof submitClipJob>[1],
  onMoved: (next: PendingTranscription) => void,
): Promise<TranscribeClipResult> {
  let current: PendingTranscription = { ...job, resubmitted: true };
  // Saved before sending, so a reload cannot send it a third time.
  await setPendingTranscription(job.queueId, current).catch(() => undefined);
  return submitClipJob(
    {
      uri: job.clipUri, fileName: job.fileName || 'clip.wav', instrument: job.instrument, tuning: job.tuning, lai: job.lai,
      capo: job.capo, separation: 'auto', consentAudio: true, consentStoreAudio: job.consentStoreAudio,
      startSec: job.startSec, endSec: job.endSec,
    },
    onStatus,
    undefined,
    (_cancel, queueId) => {
      const oldId = current.queueId;
      current = { ...current, queueId };
      resuming.add(queueId);
      onMoved(current);
      void setPendingTranscription(oldId, null).catch(() => undefined);
      void setPendingTranscription(queueId, current).catch(() => undefined);
    },
  );
}

async function resumeOne(original: PendingTranscription): Promise<void> {
  let job = original;
  let rawEvents: PitchContourEvent[] | undefined;
  try {
    const onStatus: Parameters<typeof submitClipJob>[1] = (st) => {
      if (st.status === 'done') rawEvents = st.result?.result.events;
    };
    let res: TranscribeClipResult;
    try {
      res = await pollTranscription(job.queueId, job.consentStoreAudio, onStatus);
    } catch (err) {
      if (job.resubmitted || !isJobLost(err)) throw err;
      res = await resubmit(job, onStatus, (next) => { job = next; });
    }
    // Another project is open: keep the finished job so it applies when its project is shown.
    if (!await applyClipTranscription(job, res, rawEvents)) return;
  } catch (err) {
    // Offline, signed out or server down: keep the job and try again on the next load or sign-in.
    if (isRetryable(err)) return;
    if (!(err instanceof Error && err.name === 'AbortError')) {
      const lang = getV13State().prefs.lang;
      const t = (key: string, fallback?: string) => translate(lang, key, fallback);
      showAlert({ title: t('transcribeFailed'), message: friendlyError(err, t, t('transcribeFailed')), tone: 'danger' });
    }
  }
  await setPendingTranscription(job.queueId, null).catch(() => undefined);
}

/** Offline, signed out or server down: the queued job may still finish, so keep it for a later resume. */
export function isRetryable(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const message = err instanceof Error ? err.message : '';
  return /\((401|403|5\d\d)\)|session changed/i.test(message);
}
