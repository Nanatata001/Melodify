import { router, useLocalSearchParams } from 'expo-router';
import { useI18n, type I18n } from '@/lib/v13/i18n';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Platform, Pressable, ScrollView, View } from 'react-native';

import { SessionGate } from '@/components/account/session-gate';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Bob, ProgressBar, Pulse } from '@/components/ui/motion';
import { Card, Notice, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import { needsCheck } from '@/lib/music';
import { isJobLost } from '@/lib/v13/friendly-error';
import { cancelQueueJob, getApiBase, getConfiguredApiBase, hasToken, isDemoMode, isLocalServerUrl, isUnreachable, pollQueueJob, setQueueJobStartedHandler, type PhinLai, type QueueStatus } from '@/lib/api';
import { convertResult } from '@/lib/server-result';
import { applyPhinLai, isAbort, queueProgress, STEP_KEYS, stepsFor, transcribeSection, type PhinLaiSuggestion, type Progress } from '@/lib/transcribe';
import { importTranscribedSection } from '@/lib/v13/transcription-import';
import { clearActiveJob, getState, resetDraft, setActiveJob, setServer, updateSection, useStore, useSectionContext } from '@/state/store';
import { S, shadowsFor } from '@/theme/tokens';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

type Status = 'running' | 'done' | 'error';

export default function Processing() {
  return <SessionGate><ProcessingScreen /></SessionGate>;
}

function ProcessingScreen() {
  const { t } = useI18n();
  const { C } = useTheme();
  const { sectionId } = useLocalSearchParams<{ sectionId?: string }>();
  const web = Platform.OS === 'web';
  const close = () => {
    dropJob(sectionId);
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  // Web: the progress card is the whole popup over the dimmed app; a sheet behind it only doubled the box.
  if (web) {
    return (
      <View role="dialog" aria-modal accessibilityLabel={t('btnUploadTop')} style={{ flex: 1 }}>
        <ProcessingJob sectionId={sectionId} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <TopBar safeTop title={t('btnUploadTop')} onBack={close} />
      <ProcessingJob sectionId={sectionId} />
    </View>
  );
}

/** This section's job, or the newest one when the address names none. */
const findJob = (sectionId?: string, jobs = getState().jobs) => (sectionId ? jobs.find((job) => job.sectionId === sectionId) : jobs.at(-1));

/** The user gave up on this section's job: forget it here and on the server. */
function dropJob(sectionId?: string) {
  const job = findJob(sectionId);
  if (!job) return;
  if (job.jobId && job.apiBase === getApiBase()) cancelQueueJob(job.jobId);
  clearActiveJob(job.sectionId);
}

/** Seconds since the current step began, ticking while the job runs. */
function useStepClock(running: boolean, step?: string) {
  const [clock, setClock] = useState({ step, total: 0, inStep: 0 });
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setClock((c) => ({ step, total: c.total + 1, inStep: c.step === step ? c.inStep + 1 : 0 })), 1000);
    return () => clearInterval(timer);
  }, [running, step]);
  return clock;
}

/** Native: a full screen. Web: the card alone, centred over the scrim. */
function Frame({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== 'web') return <Screen edges={['bottom']}>{children}</Screen>;
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: S.lg }}>
      <View testID="route-panel" style={{ width: '100%', maxWidth: 560 }}>{children}</View>
    </ScrollView>
  );
}

function ProcessingJob({ sectionId }: { sectionId?: string }) {
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    row: { flexDirection: 'row', alignItems: 'center', gap: S.md, minHeight: 32 },
    progRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
    dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
    backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: V13_DARK.glassModal, borderColor: V13_DARK.borderStrong, borderWidth: 1, borderRadius: V13_RADIUS.lg, overflow: 'hidden', ...shadowsFor(isDark).shadow2 },
    dialogContent: { alignItems: 'center', gap: S.md, padding: S.xl },
  }));
  const { isCompact } = useLayout();
  const activeJob = useStore((s) => findJob(sectionId, s.jobs));
  const id = sectionId || activeJob?.sectionId || '';
  const section = useStore((s) => s.sections[id]);
  const instrument = useStore((s) => (section ? s.projects[section.projectId]?.instrument : undefined) ?? activeJob?.instrument);
  useSectionContext(section, instrument);
  const separation = useStore((s) => s.sections[id]?.pinned?.separation ?? activeJob?.separation ?? s.draft.separation);
  const [startedSignedIn] = useState(() => hasToken());
  const [status, setStatus] = useState<Status>('running');
  const [attempt, setAttempt] = useState(0);
  const [importAttempt, setImportAttempt] = useState(0);
  const [importError, setImportError] = useState(false);
  const [prog, setProg] = useState<Progress | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [suggestion, setSuggestion] = useState<PhinLaiSuggestion>();
  const [changingLai, setChangingLai] = useState(false);
  const [laiError, setLaiError] = useState(false);
  const laiRequest = useRef<AbortController | null>(null);

  const jobText = useEffectEvent((...args: Parameters<I18n['t']>) => t(...args));
  const exists = !!section;
  useEffect(() => {
    if (!exists) return;
    const ctrl = new AbortController();
    const curState = getState?.();
    const job = findJob(id);
    const resumable = job?.jobId && job.apiBase === getApiBase() && hasToken() ? job : null;

    if (!resumable && curState?.sections[id]?.state === 'ok') {
      queueMicrotask(() => {
        if (!ctrl.signal.aborted) setStatus('done');
      });
      return () => ctrl.abort();
    }

    const handleErr = (e: unknown) => {
      if (ctrl.signal.aborted || isAbort(e)) return;
      // The job goes on while the connection is down: trying again reconnects to it instead of sending the audio twice.
      if (!isUnreachable(e)) clearActiveJob(id);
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
        if (!ctrl.signal.aborted) setProg({ step: 'queued', queuePos: null, fraction: 0, message: jobText('processingReconnectingToThePreviousJob') });
      });
      pollQueueJob(
        resumable.jobId,
        (st: QueueStatus) => {
          const p = queueProgress(st, steps);
          setProg(p);
          AccessibilityInfo.announceForAccessibility(p.message);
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
          setStatus('done');
          const suggested = res.suggested_phin_lai;
          const selected = resumable.lai;
          const phinLai: PhinLaiSuggestion | undefined = resumable.instrument === 'phin' && (selected === 'yai' || selected === 'noi')
            && (suggested === 'yai' || suggested === 'noi') && selected !== suggested ? { selected, suggested } : undefined;
          setSuggestion(phinLai);
          const flaggedCount = c.notes.filter(needsCheck).length;
          if (!phinLai) AccessibilityInfo.announceForAccessibility(jobText('processingTranscriptionCompleteNotesToReview', { v1: c.notes.length, v2: flaggedCount }));
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted || !isJobLost(e)) return handleErr(e);
          if (getState().sections[id]?.state === 'ok') return setStatus('done'); // the notes came before, only its song is missing
          // Same as the retry button: without the active job the next run submits the section again.
          clearActiveJob(id);
          setProg(null);
          setAttempt((n) => n + 1);
        });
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

      const keepJob = (jobId: string) => {
        if (ctrl.signal.aborted || !sec) return;
        setActiveJob({
          jobId,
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
      };
      keepJob(''); // left during the upload, Home still leads back here and the kept audio is sent again
      setQueueJobStartedHandler?.(keepJob);

      transcribeSection(
        id,
        (p) => {
          setProg(p);
          AccessibilityInfo.announceForAccessibility(p.message);
        },
        ctrl.signal,
      )
        .then((r) => {
          if (ctrl.signal.aborted) return;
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
    if (!completed.notes.length) return clearActiveJob(id);
    const ctrl = new AbortController();
    void importTranscribedSection(completed, instrument, ctrl.signal).then(() => {
      if (ctrl.signal.aborted) return;
      clearActiveJob(id); // only now: until its song is there, Home leads back to it
      resetDraft(getState().draft.projectId);
      // Also closes an upload form still open under this card.
      router.dismissTo('/score');
    }).catch(() => {
      if (!ctrl.signal.aborted) setImportError(true);
    });
    return () => ctrl.abort();
  }, [id, importAttempt, instrument, status, suggestion]);

  const clock = useStepClock(status === 'running', prog?.step);
  if (!section) {
    const expired = startedSignedIn && !hasToken();
    return (
      <Frame>
        <Card>
          <Mascot size={96} mood="oops" />
          <T v="h2">{t(expired ? 'errSignAgain' : 'processingTranscriptionJobNotFound')}</T>
          {expired ? <Button label={t('btnLogin')} onPress={() => router.push('/sign-in')} />
            : <T v="small" muted>{t('processingThisJobMayHaveBeen')}</T>}
          <Button label={t('processingBackToHome')} onPress={() => router.replace('/')} />
        </Card>
      </Frame>
    );
  }

  const steps = stepsFor(separation);
  const cur = prog ? steps.indexOf(prog.step) : 0;
  // One step can take minutes: creep towards the next step without reaching it, so the bar never looks stuck.
  const creep = prog && prog.step !== 'queued' ? 0.9 * (1 - Math.exp(-(clock.step === prog.step ? clock.inStep : 0) / 45)) / steps.length : 0;
  const empty = status === 'done' && !section.notes.length;
  const opening = status === 'done' && !suggestion && !importError && !empty;
  const pct = status === 'done' ? 100 : Math.floor(((prog?.fraction ?? 0) + creep) * 100);
  const mood = empty || status === 'error' ? 'oops' : status === 'done' ? 'happy' : 'idle';
  const flagged = status === 'done' ? section.notes.filter(needsCheck).length : 0;

  const cancel = () => {
    dropJob(id);
    router.replace('/');
  };
  const retry = () => {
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
    <Frame>
      <Card style={{ alignItems: 'center', width: '100%', maxWidth: isCompact ? undefined : 560, alignSelf: 'center' }}>
        <Bob active={status === 'running'}><Mascot size={96} mood={mood} /></Bob>
        <T v="h2" center accessibilityRole="header">
          {empty || status === 'error' ? t('processingTranscriptionFailed') : status === 'done' ? t('processingTranscriptionComplete') : t('processingListeningToYourPerformance')}
        </T>
        <T v="body" muted center accessibilityLiveRegion="polite">
          {empty ? t('processingNoNotes') : opening ? t('processingOpeningScore') : status === 'done'
            ? t('processingTranscriptionCompleteNotesToReview', { v1: section.notes.length, v2: flagged })
            : status === 'error'
              ? t('processingYourAudioAndSettingsAre', { v1: errMsg ? `${errMsg} · ` : '' })
              : (prog ? prog.message : t('processingSubmittingJobToQueue'))}
        </T>

        {status !== 'error' ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={t('processingProgress')}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
            style={{ alignSelf: 'stretch' }}>
            <View style={styles.progRow}>
              <View style={{ flex: 1 }}>
                <ProgressBar pct={pct} />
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
                </View>
              );
            })}
          </Stack>
        ) : null}


        {status === 'running' ? (
          <>
            <T v="num" muted center>{`${Math.floor(clock.total / 60)}:${String(clock.total % 60).padStart(2, '0')}`}</T>
            <T v="small" muted center>{t('processingKeepThisScreenOpenAnd')}</T>
            <Button kind="ghost" label={t('btnCancel')} onPress={cancel} />
          </>
        ) : null}

        {empty ? (
          <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
            <Button label={t('uploadChooseAnotherFile')} block onPress={() => router.replace('/new')} />
            <Button kind="ghost" label={t('processingBackToHome')} block onPress={cancel} />
          </Stack>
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
            <Button kind="ghost" label={t('uploadChooseAnotherFile')} block onPress={() => {
              dropJob(id);
              router.replace('/new');
            }} />
            <Button kind="ghost" label={t('processingGoToAccount')} block onPress={() => router.push('/sign-in')} />
            <Button kind="ghost" label={t('processingBackToHome')} block onPress={cancel} />
          </Stack>
        ) : null}
      </Card>
      {suggestion ? (
        <Modal visible transparent animationType="fade" accessibilityLabel={t('processingChooseWhetherToChangeThe')} onRequestClose={keepLai}>
          <View style={styles.backdrop}>
            <Pressable accessible={false} tabIndex={-1} style={{ position: 'absolute', inset: 0 }} onPress={keepLai} />
            <View testID="tuning-panel" style={styles.dialog} accessibilityViewIsModal>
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
    </Frame>
  );
}
