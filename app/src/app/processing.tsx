import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Bob, ProgressBar, Pulse, ShimmerBar } from '@/components/ui/motion';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { INSTR, needsCheck } from '@/lib/music';
import { getApiBase, getConfiguredApiBase, hasToken, isDemoMode, isLocalServerUrl, isUnreachable, pollQueueJob, setQueueJobStartedHandler, type PhinLai, type QueueStatus } from '@/lib/api';
import { convertResult } from '@/lib/server-result';
import { STEP_LABEL, applyPhinLai, isAbort, stepsFor, transcribeSection, type PhinLaiSuggestion, type Progress, type StepKey } from '@/lib/transcribe';
import { clearActiveJob, getState, resetDraft, setActiveJob, setServer, updateSection, useStore, useSectionContext } from '@/state/store';
import { R, S, shadowsFor } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const fmtEta = (sec: number): string => (sec < 90 ? `${Math.round(sec / 10) * 10} วินาที` : `${Math.round(sec / 60)} นาที`);

type Status = 'running' | 'done' | 'error';
const STEP_OF: Record<string, StepKey> = { queued: 'queued', decode: 'check', check: 'check', separate: 'separate', transcribe: 'transcribe', done: 'arrange' };

export default function Processing() {
  const { sectionId } = useLocalSearchParams<{ sectionId?: string }>();
  const { C } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    row: { flexDirection: 'row', alignItems: 'center', gap: S.md, minHeight: 32 },
    progRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
    skelCard: { alignSelf: 'stretch', gap: S.sm, padding: S.md, borderRadius: R.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg },
    dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
    backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: colors.surface, borderRadius: R.xl, overflow: 'hidden', ...shadowsFor(isDark).shadow2 },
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
  const [prog, setProg] = useState<Progress | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [suggestion, setSuggestion] = useState<PhinLaiSuggestion>();
  const [bpmEstimated, setBpmEstimated] = useState(true);
  const [changingLai, setChangingLai] = useState(false);
  const [laiError, setLaiError] = useState(false);
  const laiRequest = useRef<AbortController | null>(null);

  const exists = !!section;
  useEffect(() => {
    if (!exists) return;
    const ctrl = new AbortController();
    const curState = getState?.();
    const job = curState?.activeJob;
    const resumable = job && job.sectionId === id && job.apiBase === getApiBase() && hasToken() ? job : null;

    const handleErr = (e: unknown) => {
      if (ctrl.signal.aborted || isAbort(e)) return;
      clearActiveJob?.();
      setErrMsg(isUnreachable(e)
        ? (isLocalServerUrl(getApiBase())
          ? 'ติดต่อเครื่องประมวลผลไม่ได้ ตรวจว่าเปิดเซิร์ฟเวอร์อยู่ และมือถืออยู่ Wi-Fi เดียวกัน'
          : 'ติดต่อเซิร์ฟเวอร์ถอดเสียงไม่ได้ อาจกำลังเริ่มทำงานอยู่ กรุณารอสักครู่แล้วกดลองอีกครั้ง')
        : e instanceof Error ? e.message : '');
      setStatus('error');
    };

    if (resumable) {
      const steps = stepsFor(resumable.separation);
      queueMicrotask(() => {
        if (!ctrl.signal.aborted) setProg({ step: 'queued', queuePos: null, fraction: 0, message: 'กำลังเชื่อมต่อสถานะงานเดิม…' });
      });
      pollQueueJob(
        resumable.jobId,
        (st: QueueStatus) => {
          const step = STEP_OF[st.step] ?? 'transcribe';
          const i = Math.max(0, steps.indexOf(step));
          const wait = st.eta_s != null && st.eta_s >= 2 ? ` · ประมาณ ${fmtEta(st.eta_s)}` : '';
          const message = st.status === 'queued'
            ? (st.position ? `อยู่ในคิวลำดับที่ ${st.position}${wait}` : (st.step_th && st.step_th !== 'รอคิว' ? `กำลัง${st.step_th}` : `รอคิว${wait}`))
            : `กำลัง${st.step_th}${wait}`;
          const p: Progress = { step, queuePos: st.status === 'queued' ? st.position : null, fraction: i / steps.length, message };
          setProg(p);
          AccessibilityInfo.announceForAccessibility(p.message);
        },
        ctrl.signal,
      )
        .then((res) => {
          if (ctrl.signal.aborted || !getState().sections[id]) return;
          const c = convertResult(res.result, resumable.instrument, resumable.lai, resumable.tuning, resumable.capo ?? 0);
          setBpmEstimated(typeof res.result.estimated_bpm === 'number' && res.result.estimated_bpm > 30 && res.result.estimated_bpm < 300);
          updateSection(id, {
            notes: c.notes, origNotes: c.notes.map((n) => ({ ...n })), bpm: c.bpm, beatTimesMs: c.beatTimesMs, bars: c.bars, state: 'ok',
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
          if (!phinLai) AccessibilityInfo.announceForAccessibility(`ถอดเสร็จแล้ว ได้ ${c.notes.length} โน้ต มี ${flaggedCount} จุดที่ควรตรวจ`);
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
          AccessibilityInfo.announceForAccessibility(p.message);
        },
        ctrl.signal,
      )
        .then((r) => {
          if (ctrl.signal.aborted) return;
          clearActiveJob?.();
          setStatus('done');
          setSuggestion(r.phinLai);
          setBpmEstimated(r.bpmEstimated !== false);
          if (!r.phinLai) AccessibilityInfo.announceForAccessibility(`ถอดเสร็จแล้ว ได้ ${r.noteCount} โน้ต มี ${r.flagged} จุดที่ควรตรวจ`);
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

  if (!section) {
    return (
      <Screen>
        <Card>
          <Mascot size={96} mood="oops" />
          <T v="h2">ไม่พบงานถอดนี้</T>
          <T v="small" muted>งานนี้อาจถูกลบไปแล้ว กลับไปหน้าหลักเพื่อเริ่มใหม่ได้</T>
          <Button label="กลับหน้าหลัก" onPress={() => router.replace('/')} />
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
      AccessibilityInfo.announceForAccessibility(`ใช้${INSTR.phin.lai[lai][0]} ได้ ${result.noteCount} โน้ต`);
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
    <Screen>
      <Card style={{ alignItems: 'center', width: '100%', maxWidth: isCompact ? undefined : 560, alignSelf: 'center' }}>
        <Bob active={status === 'running'}><Mascot size={96} mood={mood} /></Bob>
        <T v="h2" center accessibilityRole="header">
          {status === 'done' ? 'ถอดเสร็จแล้ว' : status === 'error' ? 'ถอดไม่สำเร็จ' : 'น้องดีดกำลังฟังลายของคุณ'}
        </T>
        <T v="body" muted center accessibilityLiveRegion="polite">
          {status === 'done'
            ? `ถอดเสร็จแล้ว ได้ ${section.notes.length} โน้ต มี ${flagged} จุดที่ควรตรวจ`
            : status === 'error'
              ? `${errMsg ? `${errMsg} · ` : ''}เสียงและการตั้งค่ายังอยู่ ลองอีกครั้งได้เลย`
              : (prog?.message ?? 'กำลังส่งงานเข้าคิว')}
        </T>

        {status !== 'error' ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="ความคืบหน้า"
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
                <View key={k} style={styles.row} accessibilityLabel={`${STEP_LABEL[k]} ${done ? 'เสร็จแล้ว' : now ? 'กำลังทำ' : 'รอ'}`}>
                  <View style={[styles.dot, done && { backgroundColor: C.mint, borderColor: C.mint }, now && { borderColor: C.primary, backgroundColor: C.primarySoft }]}>
                    <Pulse active={now} size={24} />
                    {done ? <Icon name="check" size={14} color={C.onPrimary} strokeWidth={2.6} /> : null}
                  </View>
                  <T v={now ? 'bodyBold' : 'body'} color={done || now ? C.ink : C.muted}>{STEP_LABEL[k]}</T>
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
            <T v="small" muted center>ให้หน้านี้เปิดไว้จนเสร็จ และต่ออินเทอร์เน็ตไว้ตลอด</T>
            <Button kind="ghost" label="ยกเลิก" onPress={cancel} />
          </>
        ) : null}

        {status === 'done' ? (
          <Notice tone="warn">{bpmEstimated ? 'แผ่นโน้ตจัดห้องโดยสมมติจังหวะ 4/4 กรุณาตรวจจังหวะ' : 'ตรวจจับ BPM ไม่สำเร็จ ใช้ 72 BPM และสมมติจังหวะ 4/4 กรุณาตรวจและปรับจังหวะ'}</Notice>
        ) : null}

        {status === 'done' ? (
          <Button label="ดูโน้ต" iconRight="right" big onPress={() => {
            resetDraft(getState().draft.projectId);
            router.replace(`/section/${section.id}`);
          }} />
        ) : null}

        {status === 'error' ? (
          <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
            <Notice tone="warn">งานนี้ยังอยู่ในโปรเจกต์ของคุณ กดลองอีกครั้ง หรือกลับไปดูทีหลังก็ได้</Notice>
            {isDemoMode() && getConfiguredApiBase() ? (
              <Button label="เชื่อมเซิร์ฟเวอร์ Melodify แล้วลองใหม่" icon="link" block onPress={() => {
                setServer(getConfiguredApiBase());
                if (!hasToken()) router.push('/sign-in');
                else retry();
              }} />
            ) : null}
            <Button label="ลองอีกครั้ง" icon="repeat" kind={isDemoMode() && getConfiguredApiBase() ? 'soft' : 'primary'} block onPress={retry} />
            <Button kind="ghost" label="ไปหน้าบัญชี" block onPress={() => router.push('/sign-in')} />
            <Button kind="ghost" label="กลับไปโปรเจกต์" block onPress={cancel} />
          </Stack>
        ) : null}
      </Card>
      {suggestion ? (
        <Modal visible transparent animationType="fade" accessibilityLabel="เลือกว่าจะเปลี่ยนลายพิณหรือไม่" onRequestClose={keepLai}>
          <View style={styles.backdrop}>
            <View style={styles.dialog} accessibilityViewIsModal>
              <ScrollView
                style={{ width: '100%' }}
                contentContainerStyle={styles.dialogContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled">
                <Icon name="info" size={28} color={C.primary} />
                <T v="h2" center accessibilityRole="header">ต้องการเปลี่ยนลายพิณไหม?</T>
                <T v="body" center>{`คุณเลือก${INSTR.phin.lai[suggestion.selected][0]} แต่โน้ตในช่วงนี้น่าจะเข้ากับ${INSTR.phin.tunings[suggestion.suggested]}มากกว่า`}</T>
                {laiError ? <T v="small" color={C.roseInk} center accessibilityLiveRegion="assertive">เปลี่ยนลายยังไม่สำเร็จ ลองกดอีกครั้งได้</T> : null}
                <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
                  <Button label={`เปลี่ยนเป็น${INSTR.phin.lai[suggestion.suggested][0]}`} block disabled={changingLai} busy={changingLai} onPress={() => chooseLai(suggestion.suggested)} />
                  <Button label="ใช้ลายเดิม" kind="soft" block disabled={changingLai} onPress={keepLai} />
                </Stack>
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
    </Screen>
  );
}
