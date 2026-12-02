import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { confirmAction } from '@/components/share/confirm';
import { ConsentCard } from '@/components/source/consent-card';
import { RangePicker } from '@/components/source/range-picker';
import { RecordPanel, type Recording } from '@/components/source/record-panel';
import { SettingsCard } from '@/components/source/settings-card';
import {
  MAX_FILE_BYTES, MAX_SEL, clampSel, defaultSel, goHint, isVideoFile, readDuration, stripExt,
} from '@/components/source/source-utils';
import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { INSTR, fmtTime, type Instrument } from '@/lib/music';
import { hasToken } from '@/lib/api';
import { sendsWholeFile } from '@/lib/transcribe';
import { addProject, addSection, getState, resetDraft, updateDraft, updateProject, useStore, type Draft } from '@/state/store';
import { C, R, S, TOUCH } from '@/theme/tokens';

type Source = Draft['source'];
type SourceTab = Source | 'youtube';
const TABS: { key: SourceTab; icon: IconName; label: string }[] = [
  { key: 'file', icon: 'upload', label: 'ไฟล์' },
  { key: 'record', icon: 'mic', label: 'อัดเสียง' },
  { key: 'youtube', icon: 'link', label: 'YouTube' },
];

function Stepper({ current }: { current: 1 | 2 | 3 }) {
  const items = ['เลือกเสียง', 'ตั้งค่า', 'ถอด'];
  return (
    <View accessibilityLabel={`ขั้นตอน ขั้นที่ ${current} จาก 3`} style={styles.stepper}>
      {items.map((t, i) => {
        const n = i + 1;
        const done = n < current;
        const now = n === current;
        return (
          <View key={t} style={styles.step}>
            <View style={[styles.stepN, (done || now) && { backgroundColor: C.primary }]}>
              {done ? <Icon name="check" size={14} color={C.onPrimary} strokeWidth={2.6} /> : <T v="label" color={now ? C.onPrimary : C.muted}>{String(n)}</T>}
            </View>
            <T v="label" color={now ? C.primaryInk : C.muted} numberOfLines={1}>{t}</T>
          </View>
        );
      })}
    </View>
  );
}

function SourceTabs({ value, onChange }: { value: SourceTab; onChange: (s: SourceTab) => void }) {
  return (
    <View accessibilityRole="tablist" accessibilityLabel="ที่มาของเสียง" style={{ flexDirection: 'row', gap: S.sm }}>
      {TABS.map((t) => {
        const on = t.key === value;
        return (
          <Pressable key={t.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(t.key)}
            style={[styles.tab, on && { borderColor: C.primary, backgroundColor: C.primarySoft }]}>
            <Icon name={t.icon} size={22} color={on ? C.primaryInk : C.muted} />
            <T v="smallBold" color={on ? C.primaryInk : C.ink} center>{t.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function NewTranscription() {
  const { projectId } = useLocalSearchParams<{ projectId?: string }>();
  const draft = useStore((s) => s.draft);
  const project = useStore((s) => s.projects[projectId ?? '']);
  const serverBase = useStore((s) => s.serverBase);
  const user = useStore((s) => s.user);
  const [reading, setReading] = useState(false);
  const [youtubeTab, setYoutubeTab] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [fileError, setFileError] = useState<null | 'unreadable' | 'big'>(null);
  useEffect(() => {
    const context = projectId ?? null;
    if (getState().draft.projectId !== context) resetDraft(context);
  }, [projectId]);

  const audio = draft.audio;
  const hasAudio = !!audio;
  const len = draft.sel[1] - draft.sel[0];

  const missing: string[] = [];
  if (youtubeTab) missing.push('เลือกไฟล์หรืออัดเสียงแทน');
  else if (!hasAudio) missing.push('เลือกเสียง');
  if (!youtubeTab && !draft.consent) missing.push('ยินยอมส่งเสียง');
  const current: 1 | 2 | 3 = !hasAudio ? 1 : missing.length ? 2 : 3;

  const setAudio = (uri: string, name: string, dur: number, source: Source, video = false) => {
    const current = getState().draft;
    const hint = current.audioHint;
    const restoreRange = source === 'file' && hint?.name === name && Math.abs(hint.dur - dur) < 0.05;
    updateDraft({
      source, audio: { uri, name, dur, ...(video ? { video } : {}) }, audioHint: undefined,
      sel: restoreRange ? clampSel(...current.sel, dur) : defaultSel(dur), consent: false,
    });
    setFileError(null);
  };

  const pickFile = async () => {
    setFileError(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'video/*'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      const f = res.assets[0];
      if (f.size && f.size > MAX_FILE_BYTES) { setFileError('big'); return; }
      setReading(true);
      try {
        const dur = await readDuration(f.uri);
        setAudio(f.uri, f.name, dur, 'file', isVideoFile(f.name, f.mimeType));
      } catch {
        setFileError('unreadable');
      } finally {
        setReading(false);
      }
    } catch {
      setFileError('unreadable');
    }
  };

  const onRecorded = (r: Recording) => setAudio(r.uri, r.name, r.dur, 'record');

  const go = () => {
    if (missing.length) return;
    if (!audio) return;
    if (serverBase && (!user || !hasToken())) {
      router.push({ pathname: '/sign-in', params: { from: 'new', ...(projectId ? { projectId } : {}) } });
      return;
    }
    let pid = projectId ?? null;
    if (!pid || !project) {
      const p = addProject(stripExt(audio.name) || 'โปรเจกต์ใหม่', draft.instrument);
      updateProject(p.id, { songLen: audio.dur });
      pid = p.id;
    }
    const sec = addSection(pid, {
      name: draft.sectionName.trim() || 'ท่อนที่ 1',
      a: draft.sel[0], b: draft.sel[1], state: 'none',
      audioUri: audio.uri, audioStart: draft.sel[0], stored: draft.storeAudio,
    });
    router.replace(`/processing?sectionId=${sec.id}`);
  };

  const instrName = INSTR[draft.instrument as Instrument].name;

  const inspectYoutubeLink = () => {
    let valid = false;
    try {
      const parsed = new URL(youtubeUrl.trim());
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const id = host === 'youtu.be'
        ? parsed.pathname.split('/').filter(Boolean)[0]
        : parsed.searchParams.get('v') ?? parsed.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1];
      valid = ['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)
        && !!id && /^[\w-]{6,}$/.test(id);
    } catch { valid = false; }
    const title = valid ? 'ยังถอดจากลิงก์ YouTube โดยตรงไม่ได้' : 'ลิงก์ YouTube ไม่ถูกต้อง';
    const message = valid
      ? 'Melodify ไม่ดาวน์โหลดหรือดึงเสียงจาก YouTube คลิปอาจมีข้อจำกัดด้านลิขสิทธิ์ หากคุณมีสิทธิ์ใช้เสียงนี้ ให้เลือกไฟล์เสียง/วิดีโอจากเครื่อง หรืออัดเสียงพิณที่คุณเล่นเองแทน'
      : 'ตรวจรูปแบบลิงก์แล้วลองอีกครั้ง หรือเลือกไฟล์/อัดเสียงแทนได้เลย';
    if (Platform.OS === 'web') globalThis.alert?.(`${title}\n${message}`);
    else Alert.alert(title, message, [
      { text: 'เลือกไฟล์', onPress: () => { setYoutubeTab(false); updateDraft({ source: 'file' }); } },
      { text: 'อัดเสียง', onPress: () => { setYoutubeTab(false); updateDraft({ source: 'record' }); } },
      { text: 'เข้าใจแล้ว', style: 'cancel' },
    ]);
  };

  const footer = (
    <>
      <Button label={!missing.length && serverBase && !user ? 'เข้าสู่ระบบก่อนถอดโน้ต' : 'ถอดโน้ต'} iconRight="right" big block disabled={missing.length > 0} onPress={go} />
      <T v="small" muted center accessibilityLiveRegion="polite">
        {missing.length ? `ยังขาด: ${missing.join(' · ')}` : goHint(len)}
      </T>
    </>
  );

  return (
    <>
      <TopBar title="ถอดลายใหม่" overline={project ? project.name : undefined} />
      <Screen edges={['bottom']} footer={footer}>
        <Stepper current={current} />
        {audio || draft.audioHint ? (
          <Button kind="ghost" label="ล้างร่างและเริ่มใหม่" onPress={() =>
            confirmAction('ล้างร่างนี้?', 'ช่วงเสียงและการตั้งค่าของร่างนี้จะถูกล้าง', 'ล้างร่าง', () => {
              setFileError(null);
              resetDraft(projectId ?? null);
            })
          } disabled={reading} />
        ) : null}
        {project ? <Notice icon="folder">{`จะเพิ่มเป็นท่อนใหม่ใน ${project.name} (${instrName})`}</Notice> : null}

        <Card>
          <T v="h3" accessibilityRole="header">ที่มาของเสียง</T>
          {!audio && draft.audioHint ? (
            <Notice>ค่าที่ตั้งยังอยู่ ไปที่แท็บไฟล์แล้วเลือกไฟล์เดิมเพื่อคืนช่วงที่เลือก หรือใช้เสียงใหม่เพื่อเลือกช่วงใหม่</Notice>
          ) : null}
        <SourceTabs value={youtubeTab ? 'youtube' : draft.source} onChange={(s) => {
          setYoutubeTab(s === 'youtube');
          if (s !== 'youtube') updateDraft({ source: s });
        }} />

        {youtubeTab ? (
          <Stack gap={S.md}>
            <T v="small" muted>วางลิงก์เพื่อตรวจรูปแบบ ระบบจะไม่ดึงเสียงจาก YouTube</T>
            <TextInput value={youtubeUrl} onChangeText={setYoutubeUrl} autoCapitalize="none" autoCorrect={false}
              keyboardType="url" returnKeyType="go" onSubmitEditing={inspectYoutubeLink} placeholder="https://youtu.be/..."
              accessibilityLabel="ลิงก์ YouTube" style={{ minHeight: TOUCH, borderWidth: 1, borderColor: C.lineInput, borderRadius: R.md, paddingHorizontal: S.md, color: C.ink }} />
            <Button label="ตรวจลิงก์" icon="link" kind="soft" disabled={!youtubeUrl.trim()} onPress={inspectYoutubeLink} />
          </Stack>
        ) : null}

        {!youtubeTab && draft.source === 'file' ? (
            <Stack gap={S.md}>
              <View style={styles.drop}>
                <Icon name={audio?.video && !fileError ? 'video' : 'upload'} size={32} color={C.primary} />
                {audio && !fileError ? (
                  <T v="smallBold" center numberOfLines={2}>{audio.name}</T>
                ) : (
                  <T v="small" muted center>{sendsWholeFile ? 'MP3, M4A, WAV, MP4 · เมื่อกดถอดจะส่งทั้งไฟล์และถอดเฉพาะช่วงที่เลือก' : 'MP3, M4A, WAV, MP4 · เมื่อกดถอดจะส่งเฉพาะช่วงที่เลือก'}</T>
                )}
                <Button label={audio ? 'เลือกไฟล์อื่น' : 'เลือกไฟล์เสียงหรือวิดีโอ'} kind={audio ? 'soft' : 'primary'} icon="file" busy={reading} disabled={reading} onPress={pickFile} />
              </View>
              {fileError === 'unreadable' ? (
                <Notice tone="err">
                  <T v="small" color={C.roseInk}>
                    <T v="smallBold" color={C.roseInk}>อ่านไฟล์นี้ไม่ได้</T>
                    {'\n'}ไฟล์อาจเสียหรือเป็นรูปแบบที่เครื่องนี้เปิดไม่ได้ ไม่ใช่ความผิดของคุณ ลองเลือกไฟล์อื่น หรืออัดเสียงแทนก็ได้
                  </T>
                </Notice>
              ) : null}
              {fileError === 'big' ? (
                <Notice tone="err">
                  <T v="small" color={C.roseInk}>
                    <T v="smallBold" color={C.roseInk}>ไฟล์ใหญ่เกินไป</T>
                    {'\n'}ระบบรับไฟล์ได้ไม่เกิน 300 MB ลองเลือกไฟล์ที่เล็กกว่า หรืออัดเสียงช่วงที่ต้องการแทน
                  </T>
                </Notice>
              ) : null}
              {fileError ? (
                <Row wrap>
                  <Button kind="soft" label="อัดเสียงแทน" icon="mic" onPress={() => updateDraft({ source: 'record' })} />
                  <Button kind="ghost" label="เลือกไฟล์อื่น" icon="file" onPress={pickFile} />
                </Row>
              ) : null}
            </Stack>
          ) : null}

        {!youtubeTab && draft.source === 'record' ? <RecordPanel onDone={onRecorded} /> : null}

        {!youtubeTab ? <T v="small" muted>รองรับไฟล์และการอัดเสียง; YouTube ใช้ตรวจลิงก์ได้ แต่ระบบไม่ดึงเสียงจากคลิป</T> : null}
        </Card>

        {!youtubeTab && audio ? (
          <Card>
            <T v="h3" accessibilityRole="header">เลือกช่วงที่จะถอด</T>
            <T v="small"><T v="smallBold">{audio.name}</T>{` · ยาว ${fmtTime(audio.dur)}`}</T>
            <T v="small" muted>{audio.video
              ? 'ลากขอบกรอบสีม่วงตามเส้นเวลา ภาพจะเลื่อนตามจุดที่ลาก แล้วกด “ดูช่วงนี้” เพื่อตรวจก่อนส่ง'
              : 'ลากขอบกรอบสีม่วงตามเส้นเวลา แล้วกด “ฟังช่วงนี้” เพื่อตรวจเสียงก่อนส่ง'}</T>
            {audio.dur > MAX_SEL ? <Notice tone="warn">{`เพลงยาวเกิน ${MAX_SEL / 60} นาที เลือก ${MAX_SEL / 60} นาทีแรกให้แล้ว เลื่อนกรอบเพื่อเลือกช่วงอื่นได้`}</Notice> : null}
            <RangePicker key={audio.uri} uri={audio.uri} duration={audio.dur} video={!!audio.video} sel={draft.sel} onChange={(sel) => updateDraft({ sel })} />
          </Card>
        ) : null}

        {!youtubeTab ? <SettingsCard /> : null}
        {!youtubeTab ? <ConsentCard /> : null}
      </Screen>

    </>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', justifyContent: 'space-between', gap: S.sm },
  step: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  stepN: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  tab: {
    flex: 1, minHeight: 72, borderRadius: R.md, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface,
    alignItems: 'center', justifyContent: 'center', gap: 4, padding: S.sm,
  },
  drop: {
    alignItems: 'center', gap: S.md, padding: S.lg, borderRadius: R.lg, borderWidth: 1.5, borderStyle: 'dashed',
    borderColor: C.lineStrong, backgroundColor: C.surface2, minHeight: TOUCH,
  },
});
