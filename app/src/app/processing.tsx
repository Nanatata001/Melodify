import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Bob, ProgressBar, Pulse } from '@/components/ui/motion';
import { Card, Notice, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { INSTR, needsCheck } from '@/lib/music';
import { getApiBase, getConfiguredApiBase, hasToken, isDemoMode, isLocalServerUrl, isUnreachable, type PhinLai } from '@/lib/api';
import { STEP_LABEL, applyPhinLai, isAbort, stepsFor, transcribeSection, type PhinLaiSuggestion, type Progress } from '@/lib/transcribe';
import { getState, resetDraft, setServer, useStore, useSectionContext } from '@/state/store';
import { C, R, S, shadow2 } from '@/theme/tokens';

type Status = 'running' | 'done' | 'error';

export default function Processing() {
  const { sectionId } = useLocalSearchParams<{ sectionId?: string }>();
  const id = sectionId ?? '';
  const section = useStore((s) => s.sections[id]);
  const instrument = useStore((s) => section ? s.projects[section.projectId]?.instrument : undefined);
  useSectionContext(section, instrument);
  const separation = useStore((s) => s.sections[id]?.pinned?.separation ?? s.draft.separation);
  const [status, setStatus] = useState<Status>('running');
  const [attempt, setAttempt] = useState(0);
  const [prog, setProg] = useState<Progress | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [suggestion, setSuggestion] = useState<PhinLaiSuggestion>();
  const [changingLai, setChangingLai] = useState(false);
  const [laiError, setLaiError] = useState(false);
  const laiRequest = useRef<AbortController | null>(null);

  const exists = !!section;
  useEffect(() => {
    if (!exists) return;
    const ctrl = new AbortController();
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
        if (!r.phinLai) AccessibilityInfo.announceForAccessibility(`ถอดเสร็จแล้ว ได้ ${r.noteCount} โน้ต มี ${r.flagged} จุดที่ควรตรวจ`);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted || isAbort(e)) return;
        setErrMsg(isUnreachable(e)
          ? (isLocalServerUrl(getApiBase())
            ? 'ติดต่อเครื่องประมวลผลไม่ได้ ตรวจว่าเปิดเซิร์ฟเวอร์อยู่ และมือถืออยู่ Wi-Fi เดียวกัน'
            : 'ติดต่อเซิร์ฟเวอร์ถอดเสียงไม่ได้ อาจกำลังเริ่มทำงานอยู่ กรุณารอสักครู่แล้วกดลองอีกครั้ง')
          : e instanceof Error ? e.message : '');
        setStatus('error');
      });
    return () => {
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

  const cancel = () => router.replace(`/project/${section.projectId}`);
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
      <Card style={{ alignItems: 'center' }}>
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
            <ProgressBar pct={pct} working={status === 'running'} />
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
                </View>
              );
            })}
          </Stack>
        ) : null}

        {status === 'running' ? (
          <>
            <T v="small" muted center>ให้หน้านี้เปิดไว้จนเสร็จ และต่ออินเทอร์เน็ตไว้ตลอด</T>
            <Button kind="ghost" label="ยกเลิก" onPress={cancel} />
          </>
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
              <Icon name="info" size={28} color={C.primary} />
              <T v="h2" center accessibilityRole="header">ต้องการเปลี่ยนลายพิณไหม?</T>
              <T v="body" center>{`คุณเลือก${INSTR.phin.lai[suggestion.selected][0]} แต่โน้ตในช่วงนี้น่าจะเข้ากับ${INSTR.phin.tunings[suggestion.suggested]}มากกว่า`}</T>
              {laiError ? <T v="small" color={C.roseInk} center accessibilityLiveRegion="assertive">เปลี่ยนลายยังไม่สำเร็จ ลองกดอีกครั้งได้</T> : null}
              <Stack gap={S.sm} style={{ alignSelf: 'stretch' }}>
                <Button label={`เปลี่ยนเป็น${INSTR.phin.lai[suggestion.suggested][0]}`} block disabled={changingLai} busy={changingLai} onPress={() => chooseLai(suggestion.suggested)} />
                <Button label="ใช้ลายเดิม" kind="soft" block disabled={changingLai} onPress={keepLai} />
              </Stack>
            </View>
          </View>
        </Modal>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: S.md, minHeight: 32 },
  dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: C.lineStrong, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: 'rgba(23,23,43,0.5)' },
  dialog: { width: '100%', maxWidth: 420, alignItems: 'center', gap: S.md, padding: S.xl, backgroundColor: C.surface, borderRadius: R.xl, ...shadow2 },
});
