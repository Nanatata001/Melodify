import { router, useLocalSearchParams } from 'expo-router';
import { useI18n, type I18n, type Lang } from '@/lib/v13/i18n';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Bob, ProgressBar, Pulse, ShimmerBar } from '@/components/ui/motion';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import { needsCheck } from '@/lib/music';
import { getApiBase, getConfiguredApiBase, hasToken, isDemoMode, isLocalServerUrl, isUnreachable, pollQueueJob, setQueueJobStartedHandler, type PhinLai, type QueueStatus } from '@/lib/api';
import { convertResult } from '@/lib/server-result';
import { applyPhinLai, isAbort, stepsFor, transcribeSection, type PhinLaiSuggestion, type Progress, type StepKey } from '@/lib/transcribe';
import { importTranscribedSection } from '@/lib/v13/transcription-import';
import { clearActiveJob, getState, resetDraft, setActiveJob, setServer, updateSection, useStore, useSectionContext } from '@/state/store';
import { R, S, shadowsFor } from '@/theme/tokens';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const fmtEta = (sec: number, t: I18n['t']): string => (sec < 90 ? t('processingSeconds', { v1: Math.round(sec / 10) * 10 }) : t('processingMinutes', { v1: Math.round(sec / 60) }));

const STEP_KEYS: Record<StepKey, string> = {
  queued: 'processingQueued',
  check: 'processingCheckAudio',
  separate: 'processingSeparateAudio',
  transcribe: 'uploadTranscribeNotes',
  arrange: 'processingArrangeNotes',
};

type ScreenProgress = Progress & { localized?: boolean };

function progressText(progress: ScreenProgress, lang: Lang, t: I18n['t']): string {
  if (lang === 'th' || progress.localized) return progress.message;
  if (progress.queuePos) return t('processingQueuePosition', { v1: progress.queuePos, v2: '' });
  return t(STEP_KEYS[progress.step]);
}

type Status = 'running' | 'done' | 'error';
const STEP_OF: Record<string, StepKey> = { queued: 'queued', decode: 'check', check: 'check', separate: 'separate', transcribe: 'transcribe', done: 'arrange' };

export default function Processing() {
  const { t } = useI18n();
  const { C } = useTheme();
  const { sectionId } = useLocalSearchParams<{ sectionId?: string }>();
  const web = Platform.OS === 'web';
  const close = () => {
    if (!sectionId || getState()?.activeJob?.sectionId === sectionId) clearActiveJob?.();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  return (
    <View role={web ? 'dialog' : undefined} aria-modal accessibilityLabel={t('btnUploadTop')}
      style={{ flex: 1, width: '100%', alignSelf: 'center', backgroundColor: C.bg, ...(web && { maxWidth: 640, marginTop: S.lg, borderTopLeftRadius: R.lg, borderTopRightRadius: R.lg, overflow: 'hidden' }) }}>
      <TopBar safeTop title={t('btnUploadTop')} onBack={close} />
      <ProcessingJob sectionId={sectionId} />
    </View>
  );
}

function ProcessingJob({ sectionId }: { sectionId?: string }) {
  const { lang, t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    row: { flexDirection: 'row', alignItems: 'center', gap: S.md, minHeight: 32 },
    progRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
    skelCard: { alignSelf: 'stretch', gap: S.sm, padding: S.md, borderRadius: R.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg },
    dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
    backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: V13_DARK.glassModal, borderColor: V13_DARK.borderStrong, borderWidth: 1, borderRadius: V13_RADIUS.lg, overflow: 'hidden', ...shadowsFor(isDark).shadow2 },
    dialogContent: { alignItems: 'center', gap: S.md, padding: S.xl },
  }));
  const { isCompact } = useLayout();
  const activeJob = useStore((s) => s.activeJob);
  const id = sectionId || activeJob?.sectionId || '';
  const section = useStore((s) => s.sections[id]);
  const instrument = useStore((s) => (section ? s.projects[section.projectId]?.instrument : undefined) ?? activeJob?.instrument);
  useSectionContext(section, instrument);
  const separation = useStore((s) => s.sections[id]?.pinned?.separation ?? activeJob?.separation ?? s.draft.separation);
  const [status, setStatus] = useState<Status>('running');
  const [attempt, setAttempt] = useState(0);
  const [importAttempt, setImportAttempt] = useState(0);
  const [importError, setImportError] = useState(false);
  const [prog, setProg] = useState<ScreenProgress | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [suggestion, setSuggestion] = useState<PhinLaiSuggestion>();
  const [changingLai, setChangingLai] = useState(false);
  const [laiError, setLaiError] = useState(false);
  const laiRequest = useRef<AbortController | null>(null);

  const jobText = useEffectEvent((...args: Parameters<I18n['t']>) => t(...args));
  const jobAnnouncement = useEffectEvent((progress: ScreenProgress) => progressText(progress, lang, t));
  const exists = !!section;
  useEffect(() => {
    if (!exists) return;
    const ctrl = new AbortController();
    const curState = getState?.();
    const job = curState?.activeJob;
    const resumable = job && job.sectionId === id && job.apiBase === getApiBase() && hasToken() ? job : null;

    if (!resumable && curState?.sections[id]?.state === 'ok') {
      queueMicrotask(() => {
        if (!ctrl.signal.aborted) setStatus('done');
      });
      return () => ctrl.abort();
    }

    const handleErr = (e: unknown) => {
      if (ctrl.signal.aborted || isAbort(e)) return;
      clearActiveJob?.();
      setErrMsg(isUnreachable(e)
        ? (isLocalServerUrl(getApiBase())
          ? jobText('processingCannotReachTheProcessingServer')
          : jobText('processingCannotReachTheTranscriptionServer'))
        : e instanceof Error ? e.message : '');
      setStatus('error');
    };

    if (resumable) {
      const steps = stepsFor(resumable.separation);
      queueMicrotask(() => {
        if (!ctrl.signal.aborted) setProg({ step: 'queued', queuePos: null, fraction: 0, localized: true, message: jobText('processingReconnectingToThePreviousJob') });
      });
      pollQueueJob(
        resumable.jobId,
        (st: QueueStatus) => {
          const step = STEP_OF[st.step] ?? 'transcribe';
          const i = Math.max(0, steps.indexOf(step));
          const wait = st.eta_s != null && st.eta_s >= 2 ? jobText('processingAbout', { v1: fmtEta(st.eta_s, jobText) }) : '';
          const message = st.status === 'queued'
            ? (st.position ? jobText('processingQueuePosition', { v1: st.position, v2: wait }) : (step !== 'queued' ? jobText('processingWorking', { v1: jobText(STEP_KEYS[step]) }) : jobText('processingQueuedDetail', { v1: wait })))
            : jobText('processingWorkingDetail', { v1: jobText(STEP_KEYS[step]), v2: wait });
          const p: ScreenProgress = { step, localized: true, queuePos: st.status === 'queued' ? st.position : null, fraction: i / steps.length, message };
          setProg(p);
          AccessibilityInfo.announceForAccessibility(jobAnnouncement(p));
        },
        ctrl.signal,
      )
        .then((res) => {
          if (ctrl.signal.aborted || !getState().sections[id]) return;
          const c = convertResult(res.result, resumable.instrument, resumable.lai, resumable.tuning, resumable.capo ?? 0);
          updateSection(id, {
            notes: c.notes, origNotes: c.notes.map((n) => ({ ...n })), bpm: c.bpm, bars: c.bars, state: 'ok',
            doMidi: c.doMidi, tuningKey: c.tuningKey, capo: resumable.capo ?? 0, scale: c.scale, serverJobId: res.job_id, sha: res.sha,
            audioStart: resumable.audioStart,
          });
          clearActiveJob?.();
          setStatus('done');
          const suggested = res.suggested_phin_lai;
          const selected = resumable.lai;
          const phinLai: PhinLaiSuggestion | undefined = resumable.instrument === 'phin' && (selected === 'yai' || selected === 'noi')
            && (suggested === 'yai' || suggested === 'noi') && selected !== suggested ? { selected, suggested } : undefined;
          setSuggestion(phinLai);
          const flaggedCount = c.notes.filter(needsCheck).length;
          if (!phinLai) AccessibilityInfo.announceForAccessibility(jobText('processingTranscriptionCompleteNotesToReview', { v1: c.notes.length, v2: flaggedCount }));
        })
        .catch(handleErr);
    } else {
      const sec = curState?.sections[id];
      const proj = sec ? curState?.projects[sec.projectId] : undefined;
      const draft = curState?.draft;
      const pinned = sec?.pinned;
      const jobInstr = proj?.instrument ?? draft?.instrument ?? 'phin';
      const jobLai = pinned?.lai ?? draft?.lai ?? 'yai';
      const jobTuning = pinned?.tuning ?? draft?.tuning ?? 'standard';
      const jobCapo = pinned?.capo ?? (jobInstr === 'guitar' ? draft?.capo ?? 0 : 0);
      const jobSep = pinned?.separation ?? draft?.separation ?? 'off';

      setQueueJobStartedHandler?.((queueId) => {
        if (ctrl.signal.aborted || !sec) return;
        setActiveJob?.({
          jobId: queueId,
          sectionId: id,
          projectId: sec.projectId,
          title: sec.name,
          instrument: jobInstr,
          apiBase: getApiBase(),
          lai: jobLai,
          tuning: jobTuning,
          capo: jobCapo,
          separation: jobSep,
          audioStart: sec.a,
          startedAt: Date.now(),
        });
      });

      transcribeSection(
        id,
        (p) => {
          setProg(p);
          AccessibilityInfo.announceForAccessibility(jobAnnouncement(p));
        },
        ctrl.signal,
      )
        .then((r) => {
          if (ctrl.signal.aborted) return;
          clearActiveJob?.();
          setStatus('done');
          setSuggestion(r.phinLai);
          if (!r.phinLai) AccessibilityInfo.announceForAccessibility(jobText('processingTranscriptionCompleteNotesToReview', { v1: r.noteCount, v2: r.flagged }));
        })
        .catch(handleErr);
    }

    return () => {
      setQueueJobStartedHandler?.(undefined);
      ctrl.abort();
      laiRequest.current?.abort();
      laiRequest.current = null;
    };
  }, [id, exists, attempt]);

  useEffect(() => {
    if (status !== 'done' || suggestion || !instrument) return;
    const completed = getState?.().sections[id];
    if (completed?.state !== 'ok') return;
    const ctrl = new AbortController();
    void importTranscribedSection(completed, instrument, ctrl.signal).then(() => {
      if (ctrl.signal.aborted) return;
      resetDraft(getState().draft.projectId);
      router.replace('/score');
    }).catch(() => {
      if (!ctrl.signal.aborted) setImportError(true);
    });
    return () => ctrl.abort();
  }, [id, importAttempt, instrument, status, suggestion]);

  if (!section) {
    return (
      <Screen edges={['bottom']}>
        <Card>
          <Mascot size={96} mood="oops" />
          <T v="h2">{t('processingTranscriptionJobNotFound')}</T>
          <T v="small" muted>{t('processingThisJobMayHaveBeen')}</T>
          <Button label={t('processingBackToHome')} onPress={() => router.replace('/')} />
        </Card>
      </Screen>
    );
  }

  const steps = stepsFor(separation);
  const cur = prog ? steps.indexOf(prog.step) : 0;
  const pct = status === 'done' ? 100 : Math.round((prog?.fraction ?? 0) * 100);
  const mood = status === 'done' ? 'happy' : status === 'error' ? 'oops' : 'idle';
  const flagged = status === 'done' ? section.notes.filter(needsCheck).length : 0;

  const cancel = () => {
    clearActiveJob?.();
    router.replace(`/project/${section.projectId}`);
  };
  const retry = () => {
    clearActiveJob?.();
    setStatus('running');
    setProg(null);
    setAttempt((n) => n + 1);
  };
  const chooseLai = async (lai: PhinLai) => {
    if (laiRequest.current) return;
    const ctrl = new AbortController();
    laiRequest.current = ctrl;
    setChangingLai(true);
    setLaiError(false);
    try {
      const result = await applyPhinLai(id, lai, ctrl.signal);
      setSuggestion(undefined);
      AccessibilityInfo.announceForAccessibility(t('processingUsedTranscribedNotes', { v1: t(lai === 'yai' ? 'processingLaiYai' : 'processingLaiNoi'), v2: result.noteCount }));
    } catch {
      if (!ctrl.signal.aborted) setLaiError(true);
    } finally {
      if (laiRequest.current === ctrl) {
        laiRequest.current = null;
        setChangingLai(false);
      }
    }
  };
  const keepLai = () => {
    if (laiRequest.current || !suggestion) return;
    // If the confirmation failed to arrive, restore the selected lai on the server too.
    if (laiError) void chooseLai(suggestion.selected);
    else setSuggestion(undefined);
  };

  return (
    <Screen edges={['bottom']}>
      <Card style={{ alignItems: 'center', width: '100%', maxWidth: isCompact ? undefined : 560, alignSelf: 'center' }}>
        <Bob active={status === 'running'}><Mascot size={96} mood={mood} /></Bob>
        <T v="h2" center accessibilityRole="header">
          {status === 'done' ? t('processingTranscriptionComplete') : status === 'error' ? t('processingTranscriptionFailed') : t('processingListeningToYourPerformance')}
        </T>
        <T v="body" muted center accessibilityLiveRegion="polite">
          {status === 'done'
            ? t('processingTranscriptionCompleteNotesToReview', { v1: section.notes.length, v2: flagged })
            : status === 'error'
              ? t('processingYourAudioAndSettingsAre', { v1: errMsg ? `${errMsg} · ` : '' })
              : (prog ? progressText(prog, lang, t) : t('processingSubmittingJobToQueue'))}
        </T>

        {status !== 'error' ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={t('processingProgress')}
            accessibilityValue={{ min: 0, max: 100, now: pct }}
            style={{ alignSelf: 'stretch' }}>
            <View style={styles.progRow}>
              <View style={{ flex: 1 }}>
                <ProgressBar pct={pct} working={status === 'running'} />
              </View>
              <T v="num" color={C.primaryInk}>{`${pct}%`}</T>
            </View>
          </View>
        ) : null}

        {status !== 'error' ? (
          <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
            {steps.map((k, i) => {
              const done = status === 'done' || i < cur;
              const now = status === 'running' && i === cur;
              return (
                <View key={k} style={styles.row} accessibilityLabel={`${t(STEP_KEYS[k])} ${done ? t('processingDone') : now ? t('processingInProgress') : t('processingWaiting')}`}>
                  <View style={[styles.dot, done && { backgroundColor: C.mint, borderColor: C.mint }, now && { borderColor: C.primary, backgroundColor: C.primarySoft }]}>
                    <Pulse active={now} size={24} />
                    {done ? <Icon name="check" size={14} color={C.onPrimary} strokeWidth={2.6} /> : null}
                  </View>
                  <T v={now ? 'bodyBold' : 'body'} color={done || now ? C.ink : C.muted}>{t(STEP_KEYS[k])}</T>
                  {now ? <ShimmerBar height={6} style={{ width: 52, marginLeft: 'auto' }} /> : null}
                </View>
              );
            })}
          </Stack>
        ) : null}

        {status === 'running' ? (
          <View style={styles.skelCard} aria-hidden>
            <Row gap={S.sm}>
              <ShimmerBar height={10} style={{ flex: 1.2 }} />
              <ShimmerBar height={10} style={{ flex: 0.9 }} />
              <ShimmerBar height={10} style={{ flex: 1.4 }} />
            </Row>
            <Row gap={S.sm}>
              <ShimmerBar height={8} style={{ flex: 0.7 }} />
              <ShimmerBar height={8} style={{ flex: 1.5 }} />
              <ShimmerBar height={8} style={{ flex: 1 }} />
            </Row>
          </View>
        ) : null}

        {status === 'running' ? (
          <>
            <T v="small" muted center>{t('processingKeepThisScreenOpenAnd')}</T>
            <Button kind="ghost" label={t('btnCancel')} onPress={cancel} />
          </>
        ) : null}

        {importError ? (
          <>
            <Notice tone="warn">{t('footerSaveFailed')}</Notice>
            <Button label={t('processingTryAgain')} icon="repeat" onPress={() => {
              setImportError(false);
              setImportAttempt((n) => n + 1);
            }} />
          </>
        ) : null}

        {status === 'error' ? (
          <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
            <Notice tone="warn">{t('processingTheJobIsSavedIn')}</Notice>
            {isDemoMode() && getConfiguredApiBase() ? (
              <Button label={t('processingConnectToMelodifyAndRetry')} icon="link" block onPress={() => {
                setServer(getConfiguredApiBase());
                if (!hasToken()) router.push('/sign-in');
                else retry();
              }} />
            ) : null}
            <Button label={t('processingTryAgain')} icon="repeat" kind={isDemoMode() && getConfiguredApiBase() ? 'soft' : 'primary'} block onPress={retry} />
            <Button kind="ghost" label={t('processingGoToAccount')} block onPress={() => router.push('/sign-in')} />
            <Button kind="ghost" label={t('processingBackToProject')} block onPress={cancel} />
          </Stack>
        ) : null}
      </Card>
      {suggestion ? (
        <Modal visible transparent animationType="fade" accessibilityLabel={t('processingChooseWhetherToChangeThe')} onRequestClose={keepLai}>
          <View style={styles.backdrop}>
            <View style={styles.dialog} accessibilityViewIsModal>
              <ScrollView
                style={{ width: '100%' }}
                contentContainerStyle={styles.dialogContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                <Icon name="info" size={28} color={C.primary} />
                <T v="h2" center accessibilityRole="header">{t('processingChangeThePhinTuning')}</T>
                <T v="body" center>{t('processingYouSelectedButThisPassage', { v1: t(suggestion.selected === 'yai' ? 'processingLaiYai' : 'processingLaiNoi'), v2: suggestion.suggested === 'yai' ? t('processingLaiYai') + ' (E A E)' : t('processingLaiNoi') + ' (D G D)' })}</T>
                {laiError ? <T v="small" color={C.roseInk} center accessibilityLiveRegion="assertive">{t('processingCouldNotChangeTuningTry')}</T> : null}
                <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
                  <Button label={t('processingChangeTo', { v1: t(suggestion.suggested === 'yai' ? 'processingLaiYai' : 'processingLaiNoi') })} block disabled={changingLai} busy={changingLai} onPress={() => chooseLai(suggestion.suggested)} />
                  <Button label={t('processingKeepCurrentTuning')} kind="soft" block disabled={changingLai} onPress={keepLai} />
                </Stack>
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
    </Screen>
  );
}
