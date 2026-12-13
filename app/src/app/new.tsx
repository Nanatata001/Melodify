import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, TextInput, View } from 'react-native';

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
import { Badge, Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import { INSTR, fmtTime, type Instrument } from '@/lib/music';
import { checkHealth, hasToken, isYoutubeImportEnabled, previewYoutube, YoutubeBotCheckError } from '@/lib/api';
import { keepAudio, restoreAudio } from '@/lib/audio-store';
import { sendsWholeFile } from '@/lib/transcribe';
import { clearPendingDraft, readPendingDraft, writePendingDraft } from '@/state/persistence';
import { addProject, addSection, getState, resetDraft, updateDraft, updateProject, useStore, type Draft } from '@/state/store';
import { MAX_W_READ, MAX_W_WORK } from '@/theme/layout';
import { R, S, TOUCH, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

type Source = Draft['source'];
const TABS: { key: Source; icon: IconName; label: string }[] = [
  { key: 'file', icon: 'upload', label: 'ไฟล์' },
  { key: 'record', icon: 'mic', label: 'อัดเสียง' },
  { key: 'youtube', icon: 'link', label: 'YouTube' },
];

type PendingDraftPayload = {
  draft: Draft;
  audioKey?: string | null;
};

function isValidYoutubeUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const id = host === 'youtu.be'
      ? parsed.pathname.split('/').filter(Boolean)[0]
      : parsed.searchParams.get('v') ?? parsed.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1];
    return ['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)
      && !!id && /^[\w-]{6,}$/.test(id);
  } catch {
    return false;
  }
}

function Stepper({ current }: { current: 1 | 2 | 3 }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const items = ['เลือกเสียง', 'ตั้งค่า', 'ถอด'];
  return (
    <View accessibilityLabel={`ขั้นตอน ขั้นที่ ${current} จาก 3`} style={styles.stepper}>
      {items.map((t, i) => {
        const n = i + 1;
        const done = n < current;
        const now = n === current;
        return (
          <View key={t} style={styles.step}>
            <View style={[styles.stepN, (done || now) && { backgroundColor: C.primary, borderColor: C.primary }]}>
              {done ? <Icon name="check" size={14} color={C.onPrimary} strokeWidth={2.6} /> : <T v="label" color={now ? C.onPrimary : C.muted}>{String(n)}</T>}
            </View>
            <T v="label" color={now ? C.primaryInk : C.muted} numberOfLines={2} style={{ flexShrink: 1 }}>{t}</T>
          </View>
        );
      })}
    </View>
  );
}

function SourceTabs({ value, onChange }: { value: Source; onChange: (s: Source) => void }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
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
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { projectId, source: sourceParam } = useLocalSearchParams<{ projectId?: string; source?: string }>();
  const validSource: Source | null =
    sourceParam === 'file' || sourceParam === 'record' || sourceParam === 'youtube'
      ? sourceParam
      : null;
  const { isExpanded } = useLayout();
  const draft = useStore((s) => s.draft);
  const project = useStore((s) => s.projects[projectId ?? '']);
  const serverBase = useStore((s) => s.serverBase);
  const user = useStore((s) => s.user);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [ytBotCheck, setYtBotCheck] = useState(false);
  const [serverYoutubeEnabled, setServerYoutubeEnabled] = useState<boolean | null>(null);
  const youtubeEnabled = serverBase ? (serverYoutubeEnabled ?? isYoutubeImportEnabled(null)) : isYoutubeImportEnabled(null);
  const [fileError, setFileError] = useState<null | 'unreadable' | 'big'>(null);
  const draftAudioKeyRef = useRef<string | null>(null);
  const restoredForRef = useRef<string | null>(null);

  const persistPendingDraft = async (nextDraft: Draft = getState().draft) => {
    try {
      let audioKey = draftAudioKeyRef.current;
      if (nextDraft.audio && !audioKey && !/^https?:\/\//i.test(nextDraft.audio.uri)) {
        const key = `draft-${Date.now().toString(36)}`;
        const kept = await keepAudio(key, nextDraft.audio.uri, nextDraft.audio.name).catch(() => null);
        if (kept) {
          audioKey = kept.key;
          draftAudioKeyRef.current = kept.key;
        }
      }
      const payload: PendingDraftPayload = { draft: nextDraft, audioKey };
      await writePendingDraft(JSON.stringify(payload));
    } catch {
      /* best-effort draft persistence */
    }
  };

  useEffect(() => {
    const context = projectId ?? null;
    if (getState().draft.projectId !== context) {
      draftAudioKeyRef.current = null;
      resetDraft(context);
    }
    if (validSource && getState().draft.source !== validSource) {
      updateDraft({ source: validSource });
    }
  }, [projectId, validSource]);

  useEffect(() => {
    const context = projectId ?? null;
    const restoreKey = `${context ?? ''}:${user?.email ?? ''}`;
    if (restoredForRef.current === restoreKey) return;
    restoredForRef.current = restoreKey;
    let active = true;
    void readPendingDraft().then(async (raw) => {
      if (!active || !raw) return;
      try {
        const parsed = JSON.parse(raw) as PendingDraftPayload;
        if (!parsed?.draft || parsed.draft.projectId !== context) return;
        const saved = parsed.draft;
        let restoredAudio = saved.audio;
        if (saved.audio && parsed.audioKey) {
          const uri = await restoreAudio(parsed.audioKey, saved.audio.uri).catch(() => null);
          restoredAudio = uri ? { ...saved.audio, uri } : (/^https?:\/\//i.test(saved.audio.uri) ? saved.audio : null);
          draftAudioKeyRef.current = parsed.audioKey;
        } else if (saved.audio?.uri.startsWith('blob:')) {
          restoredAudio = null;
        }
        if (!active) return;
        updateDraft({
          source: validSource ?? saved.source,
          sectionName: saved.sectionName,
          instrument: saved.instrument,
          lai: saved.lai,
          tuning: saved.tuning,
          capo: saved.capo,
          separation: saved.separation,
          sel: saved.sel,
          consent: saved.consent,
          storeAudio: saved.storeAudio,
          youtubeUrl: saved.youtubeUrl ?? '',
          ...(restoredAudio ? { audio: restoredAudio } : {}),
        });
      } catch {
        /* ignore corrupt pending draft */
      }
    });
    return () => { active = false; };
  }, [projectId, user?.email]);

  useEffect(() => {
    if (!serverBase) return;
    const ctrl = new AbortController();
    void checkHealth(serverBase, { signal: ctrl.signal })
      .then((h) => { if (!ctrl.signal.aborted) setServerYoutubeEnabled(isYoutubeImportEnabled(h)); })
      .catch(() => { if (!ctrl.signal.aborted) setServerYoutubeEnabled(isYoutubeImportEnabled(null)); });
    return () => ctrl.abort();
  }, [serverBase]);

  const audio = draft.audio;
  const hasAudio = !!audio;
  const youtubeUrl = draft.youtubeUrl ?? '';
  const youtubeNeedsAudio = draft.source === 'youtube' && !hasAudio;
  const len = draft.sel[1] - draft.sel[0];

  const missing: string[] = [];
  if (youtubeNeedsAudio) missing.push('ดึงเสียงจากลิงก์ YouTube หรือเลือกไฟล์แทน');
  else if (!hasAudio) missing.push('เลือกเสียง');
  if (!youtubeNeedsAudio && !draft.consent) missing.push('ยินยอมส่งเสียง');
  const current: 1 | 2 | 3 = !hasAudio ? 1 : missing.length ? 2 : 3;

  const setAudio = (uri: string, name: string, dur: number, source: Source, video = false) => {
    const current = getState().draft;
    const hint = current.audioHint;
    const restoreRange = source === 'file' && hint?.name === name && Math.abs(hint.dur - dur) < 0.05;
    draftAudioKeyRef.current = null;
    const patch: Partial<Draft> = {
      source, audio: { uri, name, dur, ...(video ? { video } : {}) }, audioHint: undefined,
      sel: restoreRange ? clampSel(...current.sel, dur) : defaultSel(dur), consent: false,
    };
    updateDraft(patch);
    void persistPendingDraft({ ...current, ...patch });
    setFileError(null);
  };

  const processPickedFile = async (uri: string, name: string, size?: number, mimeType?: string | null) => {
    if (size && size > MAX_FILE_BYTES) { setFileError('big'); return; }
    setReading(true);
    try {
      const dur = await readDuration(uri);
      setAudio(uri, name, dur, 'file', isVideoFile(name, mimeType));
    } catch {
      setFileError('unreadable');
    } finally {
      setReading(false);
    }
  };

  const pickFile = async () => {
    setFileError(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'video/*'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      const f = res.assets[0];
      await processPickedFile(f.uri, f.name, f.size, f.mimeType);
    } catch {
      setFileError('unreadable');
    }
  };

  const handleWebDropFile = async (file: File) => {
    setFileError(null);
    const okMime = file.type.startsWith('audio/') || file.type.startsWith('video/');
    const okExt = /\.(mp3|m4a|wav|ogg|flac|aac|mp4|m4v|mov|webm|mkv|3gp|avi)$/i.test(file.name);
    if (!okMime && !okExt) {
      setFileError('unreadable');
      return;
    }
    const uri = URL.createObjectURL(file);
    await processPickedFile(uri, file.name, file.size, file.type);
  };

  const webDropProps = Platform.OS === 'web'
    ? ({
        onDragEnter: (e: { preventDefault?: () => void }) => { e.preventDefault?.(); setDragOver(true); },
        onDragOver: (e: { preventDefault?: () => void }) => { e.preventDefault?.(); setDragOver(true); },
        onDragLeave: (e: { preventDefault?: () => void }) => { e.preventDefault?.(); setDragOver(false); },
        onDrop: (e: { preventDefault?: () => void; stopPropagation?: () => void; dataTransfer?: { files?: FileList } }) => {
          e.preventDefault?.();
          e.stopPropagation?.();
          setDragOver(false);
          const f = e.dataTransfer?.files?.[0];
          if (f) void handleWebDropFile(f);
        },
      } as Record<string, unknown>)
    : {};

  const onRecorded = (r: Recording) => setAudio(r.uri, r.name, r.dur, 'record');

  const go = async () => {
    if (missing.length) return;
    if (!audio) return;
    if (serverBase && (!user || !hasToken())) {
      await persistPendingDraft(getState().draft);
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
    void clearPendingDraft().catch(() => undefined);
    router.replace(`/processing?sectionId=${sec.id}`);
  };

  const instrName = INSTR[draft.instrument as Instrument].name;

  const fetchYoutubePreview = async () => {
    const trimmed = youtubeUrl.trim();
    if (!isValidYoutubeUrl(trimmed)) {
      setYtBotCheck(false);
      setYtError('ลิงก์ YouTube ไม่ถูกต้อง กรุณาตรวจรูปแบบลิงก์แล้วลองอีกครั้ง');
      return;
    }
    setYtError(null);
    setYtBotCheck(false);
    setYtLoading(true);
    try {
      const preview = await previewYoutube(trimmed);
      setAudio(preview.audio_url, preview.title, preview.duration_s, 'youtube', false);
    } catch (e: unknown) {
      if (e instanceof YoutubeBotCheckError) {
        setYtBotCheck(true);
        setYtError(null);
      } else {
        setYtBotCheck(false);
        setYtError(e instanceof Error ? e.message : 'ดึงตัวอย่างเสียงจาก YouTube ไม่สำเร็จ');
      }
    } finally {
      setYtLoading(false);
    }
  };

  const footer = (
    <>
      <Button label={!missing.length && serverBase && !user ? 'เข้าสู่ระบบก่อนถอดโน้ต' : 'ถอดโน้ต'} iconRight="right" big block disabled={missing.length > 0} onPress={go} />
      <T v="small" muted center accessibilityLiveRegion="polite">
        {missing.length ? `ยังขาด: ${missing.join(' · ')}` : goHint(len)}
      </T>
    </>
  );

  const draftSummary = audio
    ? `${audio.name} (${fmtTime(draft.sel[0])}–${fmtTime(draft.sel[1])})`
    : draft.audioHint
      ? `${draft.audioHint.name} (${fmtTime(draft.sel[0])}–${fmtTime(draft.sel[1])})`
      : '';

  const sourceCard = (
    <Card>
      <T v="h3" accessibilityRole="header">ที่มาของเสียง</T>
      {!audio && draft.audioHint ? (
        <Notice>ค่าที่ตั้งยังอยู่ ไปที่แท็บไฟล์แล้วเลือกไฟล์เดิมเพื่อคืนช่วงที่เลือก หรือใช้เสียงใหม่เพื่อเลือกช่วงใหม่</Notice>
      ) : null}
      <SourceTabs value={draft.source} onChange={(s) => {
        setYtError(null);
        setYtBotCheck(false);
        updateDraft({ source: s });
      }} />

      {draft.source === 'youtube' ? (
        <Stack gap={S.md}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="smallBold">นำเข้าจาก YouTube</T>
            <Badge label={youtubeEnabled ? 'ทดลอง' : 'ปิดใช้งาน'} tone={youtubeEnabled ? 'info' : 'warn'} />
          </Row>
          {youtubeEnabled ? (
            <>
              <T v="small" muted>วางลิงก์ YouTube เพื่อดึงเสียงตัวอย่างมาฟังและเลือกช่วงที่จะถอด (ทดลอง)</T>
              <TextInput
                value={youtubeUrl}
                onChangeText={(text) => {
                  setYtError(null);
                  setYtBotCheck(false);
                  updateDraft({ youtubeUrl: text });
                }}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="go"
                onSubmitEditing={fetchYoutubePreview}
                placeholder="https://youtu.be/..."
                placeholderTextColor={C.muted}
                accessibilityLabel="ลิงก์ YouTube"
                style={styles.urlInput}
              />
              {ytBotCheck || ytError ? (
                <Stack gap={S.sm}>
                  <Notice tone="warn">
                    {ytBotCheck
                      ? 'YouTube บล็อกการดึงคลิปอัตโนมัติชั่วคราว (Bot Check) กรุณาเลือกไฟล์จากเครื่องหรืออัดเสียงแทน'
                      : ytError}
                  </Notice>
                  <Row wrap>
                    <Button
                      kind="soft"
                      label="เลือกไฟล์แทน"
                      icon="file"
                      onPress={() => {
                        setYtBotCheck(false);
                        setYtError(null);
                        updateDraft({ source: 'file' });
                        void pickFile();
                      }}
                    />
                    <Button
                      kind="soft"
                      label="อัดเสียงแทน"
                      icon="mic"
                      onPress={() => {
                        setYtBotCheck(false);
                        setYtError(null);
                        updateDraft({ source: 'record' });
                      }}
                    />
                  </Row>
                </Stack>
              ) : null}
              <Button
                label={audio && draft.source === 'youtube' ? 'ดึงเสียงจากลิงก์ใหม่' : 'ดึงตัวอย่างเสียง'}
                icon="link"
                kind="soft"
                busy={ytLoading}
                disabled={!youtubeUrl.trim() || ytLoading}
                onPress={fetchYoutubePreview}
              />
            </>
          ) : (
            <>
              <Notice tone="warn">
                {serverBase
                  ? 'ฟีเจอร์นำเข้าจาก YouTube (ทดลอง) ยังไม่เปิดใช้งานบนเซิร์ฟเวอร์นี้ กรุณาเลือกไฟล์จากเครื่องหรืออัดเสียงแทน'
                  : 'กรุณาเชื่อมต่อเซิร์ฟเวอร์ Melodify ก่อนใช้งานนำเข้า YouTube หรือเลือกไฟล์/อัดเสียงแทน'}
              </Notice>
              <Row wrap>
                <Button kind="soft" label="เลือกไฟล์จากเครื่อง" icon="file" onPress={() => updateDraft({ source: 'file' })} />
                <Button kind="soft" label="อัดเสียงจากไมค์" icon="mic" onPress={() => updateDraft({ source: 'record' })} />
              </Row>
            </>
          )}
        </Stack>
      ) : null}

      {draft.source === 'file' ? (
        <Stack gap={S.md}>
          <View {...webDropProps} style={[styles.drop, dragOver && styles.dropOver]}>
            <Icon name={audio?.video && !fileError ? 'video' : 'upload'} size={32} color={C.primary} />
            {audio && !fileError ? (
              <T v="smallBold" center numberOfLines={2}>{audio.name}</T>
            ) : (
              <T v="small" muted center>
                {Platform.OS === 'web'
                  ? `ลากไฟล์มาวางที่นี่ หรือเลือกไฟล์ · ${sendsWholeFile ? 'ส่งทั้งไฟล์และถอดเฉพาะช่วงที่เลือก' : 'ส่งเฉพาะช่วงที่เลือก'}`
                  : sendsWholeFile
                    ? 'MP3, M4A, WAV, MP4 · เมื่อกดถอดจะส่งทั้งไฟล์และถอดเฉพาะช่วงที่เลือก'
                    : 'MP3, M4A, WAV, MP4 · เมื่อกดถอดจะส่งเฉพาะช่วงที่เลือก'}
              </T>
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

      {draft.source === 'record' ? <RecordPanel onDone={onRecorded} /> : null}

      {draft.source !== 'youtube' ? <T v="small" muted>รองรับไฟล์เสียง/วิดีโอ และการอัดเสียงจากไมค์</T> : null}
    </Card>
  );

  const rangeCard = audio ? (
    <Card>
      <T v="h3" accessibilityRole="header">เลือกช่วงที่จะถอด</T>
      <T v="small"><T v="smallBold">{audio.name}</T>{` · ยาว ${fmtTime(audio.dur)}`}</T>
      <T v="small" muted>{audio.video
        ? 'ลากขอบกรอบสีม่วงตามเส้นเวลา ภาพจะเลื่อนตามจุดที่ลาก แล้วกด “ดูช่วงนี้” เพื่อตรวจก่อนส่ง'
        : 'ลากขอบกรอบสีม่วงตามเส้นเวลา แล้วกด “ฟังช่วงนี้” เพื่อตรวจเสียงก่อนส่ง'}</T>
      {audio.dur > MAX_SEL ? <Notice tone="warn">{`เพลงยาวเกิน ${MAX_SEL / 60} นาที เลือก ${MAX_SEL / 60} นาทีแรกให้แล้ว เลื่อนกรอบเพื่อเลือกช่วงอื่นได้`}</Notice> : null}
      <RangePicker key={audio.uri} uri={audio.uri} duration={audio.dur} video={!!audio.video} sel={draft.sel} onChange={(sel) => updateDraft({ sel })} />
    </Card>
  ) : null;

  return (
    <>
      <TopBar safeTop maxWidth={isExpanded ? MAX_W_WORK : MAX_W_READ} title="ถอดลายใหม่" overline={project ? project.name : undefined} />
      <Screen edges={['bottom']} maxWidth={isExpanded ? MAX_W_WORK : MAX_W_READ} footer={footer}>
        <Stepper current={current} />
        {audio || draft.audioHint ? (
          <Notice tone="info" icon="file">
            <Stack gap={S.sm}>
              <T v="small" color={C.primaryInk}>
                <T v="smallBold" color={C.primaryInk}>มีร่างที่ทำค้างไว้</T>
                {draftSummary ? ` · ${draftSummary}` : ''}
              </T>
              <Row wrap>
                <Button
                  kind="ghost"
                  label="ล้างร่างและเริ่มใหม่"
                  disabled={reading || ytLoading}
                  onPress={() =>
                    confirmAction('ล้างร่างนี้?', 'ช่วงเสียงและการตั้งค่าของร่างนี้จะถูกล้าง', 'ล้างร่าง', () => {
                      setFileError(null);
                      setYtError(null);
                      setYtBotCheck(false);
                      draftAudioKeyRef.current = null;
                      void clearPendingDraft().catch(() => undefined);
                      resetDraft(projectId ?? null);
                    })
                  }
                />
              </Row>
            </Stack>
          </Notice>
        ) : null}
        {project ? <Notice icon="folder">{`จะเพิ่มเป็นท่อนใหม่ใน ${project.name} (${instrName})`}</Notice> : null}

        {isExpanded ? (
          <View style={styles.columns}>
            <View style={styles.leftCol}>
              {sourceCard}
              {rangeCard}
            </View>
            {!youtubeNeedsAudio ? (
              <View style={styles.rightCol}>
                <SettingsCard />
                <ConsentCard />
              </View>
            ) : null}
          </View>
        ) : (
          <>
            {sourceCard}
            {rangeCard}
            {!youtubeNeedsAudio ? <SettingsCard /> : null}
            {!youtubeNeedsAudio ? <ConsentCard /> : null}
          </>
        )}
      </Screen>
    </>
  );
}

const makeStyles = (C: Colors) => ({
  stepper: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, gap: S.sm },
  step: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minWidth: 0 },
  stepN: {
    width: 24, height: 24, borderRadius: 12, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line,
    alignItems: 'center' as const, justifyContent: 'center' as const, flexShrink: 0,
  },
  tab: {
    flex: 1, minHeight: 72, borderRadius: R.md, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface,
    alignItems: 'center' as const, justifyContent: 'center' as const, gap: 4, padding: S.sm,
  },
  drop: {
    alignItems: 'center' as const, gap: S.md, padding: S.lg, borderRadius: R.lg, borderWidth: 1.5, borderStyle: 'dashed' as const,
    borderColor: C.lineStrong, backgroundColor: C.surface2, minHeight: TOUCH,
  },
  dropOver: { borderColor: C.primary, backgroundColor: C.primarySoft },
  urlInput: {
    minHeight: TOUCH, borderWidth: 1, borderColor: C.lineInput, backgroundColor: C.surface,
    borderRadius: R.md, paddingHorizontal: S.md, color: C.ink,
  },
  columns: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: S.lg },
  leftCol: { flex: 1.2, minWidth: 0, gap: S.lg },
  rightCol: { flex: 0.85, maxWidth: 460, minWidth: 0, gap: S.lg },
});
