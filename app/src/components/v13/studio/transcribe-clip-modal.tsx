/**
 * Melody Studio v1.3 — In-Place Clip Transcription Modal
 *
 * Guarantees:
 * - Restricts instrument options to backend-supported 'phin' | 'guitar' (prevents 422).
 * - Uses valid profile tuning keys ("" | "yai" | "noi" | "standard").
 * - Includes required audio consent checkbox + 180-day storage checkbox with Demucs stem hint.
 * - Rolls back any newly added layer if transcription fails and stays in Studio with a clear error.
 */
import { friendlyError } from '@/lib/v13/friendly-error';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  GlassBadge,
  GlassButton,
  GlassModal,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { checkHealth, getApiBase, queueEtaSeconds, type PitchContourEvent, type QueueStatus } from '@/lib/api';
import { selectedRangeWav } from '@/lib/segment';
import { transcribeClipOnBackend } from '@/lib/v13/backend-bridge';
import { applyClipTranscription, isRetryable } from '@/lib/v13/clip-transcription';
import { getPendingTranscriptions, setPendingTranscription, type PendingTranscription } from '@/lib/v13/storage';
import { getActiveV13Project, getV13State, removeV13Layer } from '@/state/v13-store';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { BackendInstrument, BackendTuningKey, StudioClip } from '@/types/v13';

export interface TranscribeClipModalProps {
  visible: boolean;
  clip: StudioClip | null;
  /** If a temporary layer was created just for this upload, pass its ID for rollback on failure. */
  rollbackLayerId?: string | null;
  onClose: () => void;
  onCompleted?: () => void;
}

const TUNING_OPTIONS: { key: BackendTuningKey; label: string }[] = [
  { key: '', label: 'upTuningAuto' },
  { key: 'yai', label: 'phinYai' },
  { key: 'noi', label: 'phinNoi' },
  { key: 'standard', label: 'standardGuitar' },
];
const TRANSCRIPTION_STEPS = ['decode', 'check', 'separate', 'transcribe'];

export function TranscribeClipModal({
  visible,
  clip,
  rollbackLayerId,
  onClose,
  onCompleted,
}: TranscribeClipModalProps) {
  const { lang, t } = useI18n();
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const [instrument, setInstrument] = useState<BackendInstrument>('phin');
  const [tuning, setTuning] = useState<BackendTuningKey>('');
  // Sending audio, and keeping it on the server for 180 days, are opt-in (PDPA): never pre-ticked.
  const [consentAudio, setConsentAudio] = useState(false);
  const [consentStoreAudio, setConsentStoreAudio] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<QueueStatus | null>(null);
  const [cancelJob, setCancelJob] = useState<(() => Promise<void>) | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [resumesLater, setResumesLater] = useState(false);
  const [canSeparate, setCanSeparate] = useState(true);
  const [maxSec, setMaxSec] = useState(Infinity);
  const clipSec = (clip?.duration ?? 0) * (clip?.stretchRate || 1);

  useEffect(() => {
    const base = getApiBase();
    if (!visible || !base) return;
    const controller = new AbortController();
    void checkHealth(base, { signal: controller.signal }).then((health) => {
      setCanSeparate(health.separation !== false);
      setMaxSec(health.max_segment_s ?? Infinity);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [visible]);

  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);

  const handleCancel = async () => {
    if (!cancelJob || cancelling) return;
    setCancelling(true);
    setErrorText(null);
    try {
      await cancelJob();
    } catch (err) {
      setErrorText(friendlyError(err, t, t('transcribeFailed')));
    } finally {
      setCancelling(false);
    }
  };

  const handleConfirm = async () => {
    if (!clip?.uri) {
      setErrorText(t('clipNoFile'));
      return;
    }
    if (!consentAudio) {
      setErrorText(t('clipConsentNeeded'));
      return;
    }

    setBusy(true);
    setErrorText(null);
    setResumesLater(false);
    const controller = new AbortController();
    request.current = controller;

    const project = getActiveV13Project();
    const projectId = project?.id;
    const scoreRevision = project?.scoreRevision ?? 0;
    const capo = instrument === 'guitar' ? project?.capo ?? 0 : 0;
    const lai = tuning === 'noi' || tuning === 'yai' ? tuning : undefined;
    const fingeringPref = getV13State().prefs.fingeringPref ?? 'auto';
    let rawEvents: PitchContourEvent[] | undefined;
    let pending: PendingTranscription | null = null;
    let keepPending = false;
    try {
      const from = clip.trimStart || 0;
      const fileSec = project?.media?.find(({ id }) => id === clip.mediaId)?.duration ?? 0;
      let range = from > 0 || clipSec > maxSec || clipSec < fileSec - 0.1
        ? { startSec: from, endSec: from + Math.min(clipSec, maxSec) } : undefined;
      let uri = clip.uri;
      // The score plays its source from 0, so a part from the middle becomes a file of its own.
      // shortcut: phones cannot cut audio; there the source plays from the file's start, until a native cutter exists.
      const cut = range && from > 0 ? await selectedRangeWav(uri, range.startSec, range.endSec) : null;
      if (cut) {
        uri = URL.createObjectURL(cut.blob);
        range = undefined;
      }
      const res = await transcribeClipOnBackend(
        {
          uri,
          fileName: cut ? 'clip.wav' : clip.name || 'clip.wav',
          ...range,
          instrument,
          tuning, lai, capo,
          separation: 'auto',
          consentAudio,
          consentStoreAudio,
        },
        (st) => {
          if (st.status === 'done') rawEvents = st.result?.result.events;
          setProgress(st);
        },
        controller.signal,
        (cancel, queueId) => {
          setCancelJob(() => async () => {
            await cancel();
            controller.abort();
          });
          if (!projectId) return;
          // This run replaces an older job for the project still waiting to resume, so a stale result cannot land later.
          for (const old of getPendingTranscriptions()) {
            if (old.projectId === projectId) void setPendingTranscription(old.queueId, null).catch(() => undefined);
          }
          pending = {
            queueId, projectId, instrument, tuning, lai, capo, fingeringPref, scoreRevision, consentStoreAudio,
            clipUri: uri, ...range, clipDuration: Math.min(clip.duration || 30, maxSec), fileName: cut ? 'clip.wav' : clip.name || undefined,
          };
          // Remembered so a reload mid-job resumes it instead of losing the result.
          void setPendingTranscription(queueId, pending).catch(() => undefined);
        },
      );

      if (!pending || !(await applyClipTranscription(pending, res, rawEvents))) {
        keepPending = pending !== null;
        onClose();
        return;
      }

      onCompleted?.();
      onClose();
    } catch (err) {
      if (!request.current) return;
      // Rollback any newly added layer so no orphan layer remains in Studio
      if (rollbackLayerId && getActiveV13Project()?.id === projectId) {
        removeV13Layer(rollbackLayerId, { recordUndo: false });
      }
      const aborted = controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      // A network, sign-in or server hiccup does not stop the queued job: keep it so the next load or sign-in resumes it.
      keepPending = !aborted && pending !== null && isRetryable(err);
      setResumesLater(keepPending);
      if (aborted) onClose();
      else setErrorText(friendlyError(err, t, t('transcribeFailed')));
    } finally {
      if (pending && request.current && !keepPending) void setPendingTranscription((pending as PendingTranscription).queueId, null).catch(() => undefined);
      request.current = null;
      setBusy(false);
      setProgress(null);
      setCancelJob(null);
    }
  };

  const eta = queueEtaSeconds(progress?.eta_s);
  const stage = progress?.step ? TRANSCRIPTION_STEPS.indexOf(progress.step) + 1 : 0;
  const statusText = progress?.upload != null ? t('uploadPercent', { percent: Math.round(progress.upload * 100) }) : [
    lang === 'th' && progress?.step_th ? progress.step_th : t('transcribing'),
    progress?.position != null ? `#${progress.position}` : stage ? `${stage}/${TRANSCRIPTION_STEPS.length}` : null,
    eta != null ? new Intl.NumberFormat(lang, { style: 'unit', unit: 'second' }).format(eta) : null,
  ].filter(Boolean).join(' · ');

  return (
    <GlassModal
      visible={visible}
      onClose={() => {
        if (!busy) onClose();
        else void handleCancel();
      }}
      title={t('btnTranscribeSelection')}
    >
      <View style={styles.body}>
        <Text style={[styles.clipLabel, { color: T.text }]}>
          {clip ? t('selectedClip', { name: clip.name }) : t('toastNoTrackSelected')}
        </Text>

        {clipSec > maxSec ? (
          <View role="alert"><GlassBadge label={t('clipOverServerLimit', { v1: maxSec / 60 })} tone="warn" /></View>
        ) : null}

        {/* Backend-supported instruments ONLY (phin | guitar) */}
        <View style={styles.section}>
          <Text style={[styles.label, { color: T.text2 }]}>{t('upInstrumentLbl')}</Text>
          <View style={styles.pillRow}>
            <GlassPill
              label={t('phin3')}
              active={instrument === 'phin'}
              disabled={busy}
              onPress={() => { setInstrument('phin'); setTuning(''); }}
            />
            <GlassPill
              label={t('guitar6')}
              active={instrument === 'guitar'}
              disabled={busy}
              onPress={() => { setInstrument('guitar'); setTuning(''); }}
            />
          </View>
        </View>

        {/* Valid profile tuning keys */}
        <View style={styles.section}>
          <Text style={[styles.label, { color: T.text2 }]}>{t('upTuningLbl')}</Text>
          <View style={styles.pillRow}>
            {TUNING_OPTIONS.filter((opt) => !opt.key || (instrument === 'guitar') === (opt.key === 'standard')).map((opt) => (
              <GlassPill
                key={opt.key || 'auto'}
                label={t(opt.label)}
                active={tuning === opt.key}
                disabled={busy}
                onPress={() => setTuning(opt.key)}
              />
            ))}
          </View>
        </View>

        {/* Consent checkboxes */}
        <View style={styles.section}>
          <GlassPill
            label={`${consentAudio ? '✓ ' : ''}${t('consentAudioLbl')}`}
            active={consentAudio}
            disabled={busy}
            onPress={() => setConsentAudio((v) => !v)}
          />
          <GlassPill
            label={`${consentStoreAudio ? '✓ ' : ''}${t('storeAudio180')}`}
            active={consentStoreAudio}
            disabled={busy}
            onPress={() => setConsentStoreAudio((v) => !v)}
          />
          <Text style={[styles.hint, { color: T.text3 }]}>
            {t(canSeparate ? 'demucsStorage' : 'uploadNoSeparation')}
          </Text>
        </View>

        {busy ? <View accessibilityLiveRegion="polite"><GlassBadge label={statusText} tone="accent" /></View> : null}
        {errorText ? <View role="alert"><GlassBadge label={errorText} tone="danger" /></View> : null}
        {resumesLater ? <Text style={[styles.hint, { color: T.text2 }]}>{t('transcribeResumesLater')}</Text> : null}

        <View style={styles.actions}>
          <View style={styles.flex}>
            <GlassButton
              variant="ghost"
              size="md"
              fullWidth
              label={t(busy ? 'btnCancel' : 'btnClose')}
              disabled={busy && (!cancelJob || cancelling)}
              onPress={busy ? () => void handleCancel() : onClose}
            />
          </View>
          <View style={styles.flex}>
            <GlassButton
              variant="primary"
              size="md"
              fullWidth
              label={busy ? t('transcribing') : t('btnConfirm')}
              disabled={busy}
              onPress={() => void handleConfirm()}
            />
          </View>
        </View>
      </View>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: V13_SPACE.md,
  },
  clipLabel: {
    fontSize: 14,
    fontFamily: F.bold,
  },
  section: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontFamily: F.semibold,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  hint: {
    fontFamily: F.regular,
    fontSize: 11,
    lineHeight: 16,
  },
  actions: {
    flexDirection: 'row',
    gap: V13_SPACE.sm,
    marginTop: V13_SPACE.xs,
  },
  flex: {
    flex: 1,
  },
});
