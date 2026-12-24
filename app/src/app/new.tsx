import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, TextInput, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { confirmAction } from '@/components/share/confirm';
import { ConsentCard } from '@/components/source/consent-card';
import { RangePicker } from '@/components/source/range-picker';
import { RecordPanel, type Recording } from '@/components/source/record-panel';
import { SettingsCard } from '@/components/source/settings-card';
import {
  MAX_FILE_BYTES, MAX_SEL, clampSel, defaultSel, estimateSec, isVideoFile, readDuration, stripExt,
} from '@/components/source/source-utils';
import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Badge, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { RouteDialog } from '@/components/ui/route-dialog';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import { fmtTime } from '@/lib/music';
import { checkHealth, fetchMediaLink, hasToken, isUnreachable, isYoutubeImportEnabled, previewYoutube, YoutubeBotCheckError } from '@/lib/api';
import { keepAudio, restoreAudio } from '@/lib/audio-store';
import { sendsWholeFile } from '@/lib/transcribe';
import { clearPendingDraft, readPendingDraft, writePendingDraft } from '@/state/persistence';
import { addProject, addSection, getState, resetDraft, updateDraft, updateProject, useStore, type Draft } from '@/state/store';
import { isTouchDevice, MAX_W_READ, MAX_W_WORK } from '@/theme/layout';
import { R, S, TOUCH, type Colors } from '@/theme/tokens';
import { GlassCard } from '@/components/v13/glass/primitives';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

type Source = Draft['source'];
const TABS: { key: Source; icon: IconName; label: string }[] = [
  { key: 'file', icon: 'upload', label: 'uploadFile' },
  { key: 'youtube', icon: 'link', label: 'uploadLinkTab' },
  { key: 'record', icon: 'mic', label: 'btnRec' },
];

type PendingDraftPayload = {
  draft: Draft;
  audioKey?: string | null;
};

// Social platforms the worker fetches with yt-dlp (any post path; the worker validates further).
const PLATFORM_HOSTS = ['facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.watch', 'tiktok.com', 'm.tiktok.com',
  'vm.tiktok.com', 'vt.tiktok.com'];

function isPlatformUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (PLATFORM_HOSTS.includes(host)) return parsed.pathname.replace(/\//g, '') !== '';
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
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const items = [t('uploadChooseAudio'), t('btnSettings'), t('uploadTranscribe')];
  return (
    <View accessibilityLabel={t('uploadStepOf', { v1: current })} style={styles.stepper}>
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
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <View accessibilityRole="tablist" accessibilityLabel={t('uploadAudioSource')} style={styles.tabs}>
      {TABS.map((tab) => {
        const on = tab.key === value;
        return (
          <Pressable key={tab.key} accessibilityRole="tab" accessibilityLabel={t(tab.label)} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => onChange(tab.key)}
            style={[styles.tab, on && { backgroundColor: V13_DARK.glass3 }]}>
            <Icon name={tab.icon} size={16} color={on ? C.primaryInk : C.muted} />
            <T v="smallBold" color={on ? C.primaryInk : C.ink} center>{t(tab.label)}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function NewTranscription() {
  const { t } = useI18n();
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
  const mediaRequest = useRef<AbortController | null>(null);
  useEffect(() => () => mediaRequest.current?.abort(), []);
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
  }, [projectId, user?.email, validSource]);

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
  if (youtubeNeedsAudio) missing.push(t('uploadLoadAudioFromAYoutube'));
  else if (!hasAudio) missing.push(t('uploadChooseAudio'));
  if (!youtubeNeedsAudio && !draft.consent) missing.push(t('uploadConsentToSendAudio'));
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
      const p = addProject(stripExt(audio.name) || t('uploadNewProject'), draft.instrument);
      updateProject(p.id, { songLen: audio.dur });
      pid = p.id;
    }
    const sec = addSection(pid, {
      name: draft.sectionName.trim() || t('uploadSection'),
      a: draft.sel[0], b: draft.sel[1], state: 'none',
      audioUri: audio.uri, audioStart: draft.sel[0], stored: draft.storeAudio,
    });
    void clearPendingDraft().catch(() => undefined);
    router.replace(`/processing?sectionId=${sec.id}`);
  };

  const instrName = t(draft.instrument === 'phin' ? 'sharingPhin' : 'sharingGuitar');
  const eta = estimateSec(len);

  const fetchYoutubePreview = async () => {
    if (ytLoading) return;
    const trimmed = youtubeUrl.trim();
    const isYoutube = isPlatformUrl(trimmed);
    let linkError: string | null = null;
    if (isYoutube && !youtubeEnabled) linkError = t('uploadThisServerHasNotEnabled');
    else if (!isYoutube && !/^https?:\/\/[^\s]+$/i.test(trimmed)) linkError = t('uploadLinkInvalid', 'ลิงก์ไม่ถูกต้อง ต้องขึ้นต้นด้วย http:// หรือ https://');
    if (linkError) {
      setYtBotCheck(false);
      setYtError(linkError);
      return;
    }
    setYtError(null);
    setYtBotCheck(false);
    const ctrl = new AbortController();
    mediaRequest.current = ctrl;
    setYtLoading(true);
    try {
      if (isYoutube) {
        const preview = await previewYoutube(trimmed, ctrl.signal);
        const dur = preview.duration_s > 0 ? preview.duration_s : await readDuration(preview.audio_url);
        if (!ctrl.signal.aborted) setAudio(preview.audio_url, preview.title, dur, 'youtube', false);
      } else {
        // A direct file link: the worker downloads it, then the app reads its length like a picked file.
        const media = await fetchMediaLink(trimmed, ctrl.signal);
        let dur: number;
        try {
          dur = await readDuration(media.audio_url);
        } catch {
          throw new Error(t('uploadLinkNotMedia', 'ลิงก์นี้ไม่ใช่ไฟล์เสียงหรือวิดีโอที่เปิดได้'));
        }
        if (!ctrl.signal.aborted) setAudio(media.audio_url, media.title, dur, 'youtube', isVideoFile(media.title, null));
      }
    } catch (e: unknown) {
      if (ctrl.signal.aborted) return;
      if (e instanceof YoutubeBotCheckError) {
        setYtBotCheck(true);
        setYtError(null);
      } else {
        setYtBotCheck(false);
        setYtError(isUnreachable(e) ? t('errNetwork') : e instanceof Error ? e.message : t('uploadCouldNotLoadTheYoutube'));
      }
    } finally {
      mediaRequest.current = null;
      setYtLoading(false);
    }
  };

  const footer = (
    <>
      <Button label={!missing.length && serverBase && !user ? t('uploadSignInToTranscribe') : t('uploadTranscribeNotes')} iconRight="right" big block disabled={missing.length > 0} onPress={go} />
      <T v="small" muted center accessibilityLiveRegion="polite">
        {missing.length ? t('uploadStillNeeded', { v1: missing.join(' · ') }) : t('uploadReadyHint', {
          scope: t(sendsWholeFile ? 'uploadSendWhole' : 'uploadSendSelection'),
          duration: fmtTime(len),
          eta: eta < 90 ? t('processingSeconds', { v1: Math.round(eta / 10) * 10 }) : t('processingMinutes', { v1: Math.round(eta / 60) }),
          tip: len > 60 ? t('uploadShortRangeTip') : '',
        })}
      </T>
    </>
  );

  const draftSummary = audio
    ? `${audio.name} (${fmtTime(draft.sel[0])}–${fmtTime(draft.sel[1])})`
    : draft.audioHint
      ? `${draft.audioHint.name} (${fmtTime(draft.sel[0])}–${fmtTime(draft.sel[1])})`
      : '';

  const sourceCard = (
    <GlassCard elevated style={styles.panel}>
      <T v="h3" accessibilityRole="header">{t('uploadAudioSource')}</T>
      {!audio && draft.audioHint ? (
        <Notice>{t('uploadYourSettingsAreSavedChoose')}</Notice>
      ) : null}
      <SourceTabs value={draft.source} onChange={(s) => {
        mediaRequest.current?.abort();
        setYtError(null);
        setYtBotCheck(false);
        updateDraft({ source: s });
      }} />

      {draft.source === 'youtube' ? (
        <Stack gap={S.md}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="smallBold">{t('uploadImportFromLink', 'นำเข้าจากลิงก์')}</T>
            <Badge label={serverBase ? t('uploadExperimental') : t('uploadDisabled')} tone={serverBase ? 'info' : 'warn'} />
          </Row>
          {serverBase ? (
            <>
              <T v="small" muted>{t('uploadPasteLinkHint', 'วางลิงก์จาก YouTube, Facebook, TikTok หรือลิงก์ไฟล์เสียง/วิดีโอโดยตรง (.mp3 .wav .m4a .mp4)')}</T>
              <TextInput
                editable={!ytLoading}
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
                placeholder="https://..."
                placeholderTextColor={C.muted}
                accessibilityLabel={t('uploadLinkLabel', 'ลิงก์วิดีโอหรือไฟล์เสียง')}
                style={styles.urlInput}
              />
              {ytBotCheck || ytError ? (
                <Stack gap={S.sm}>
                  <Notice tone="warn">
                    {ytBotCheck
                      ? t('uploadYoutubeTemporarilyBlockedTheAutomatic')
                      : ytError}
                  </Notice>
                  <Row wrap>
                    <Button
                      kind="soft"
                      label={t('uploadChooseAFileInstead')}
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
                      label={t('uploadRecordAudioInstead')}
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
                label={audio && draft.source === 'youtube' ? t('uploadLoadAudioFromANew') : t('uploadLoadAudioPreview')}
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
                {t('uploadConnectToAMelodifyServer')}
              </Notice>
              <Row wrap>
                <Button kind="soft" label={t('upPickFile')} icon="file" onPress={() => updateDraft({ source: 'file' })} />
                <Button kind="soft" label={t('uploadRecordWithMicrophone')} icon="mic" onPress={() => updateDraft({ source: 'record' })} />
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
                  ? t(isTouchDevice() ? 'uploadPickAFileOr' : 'uploadDropAFileHereOr', { v1: sendsWholeFile ? t('uploadSendWhole') : t('uploadSendSelection') })
                  : sendsWholeFile
                    ? t('uploadMpMAWavMp')
                    : t('uploadMpMAWavMpDetail')}
              </T>
            )}
            <Button label={audio ? t('uploadChooseAnotherFile') : t('uploadChooseAnAudioOrVideo')} kind={audio ? 'soft' : 'primary'} icon="file" busy={reading} disabled={reading} onPress={pickFile} />
          </View>
          {fileError === 'unreadable' ? (
            <Notice tone="err">
              <T v="small" color={C.roseInk}>
                <T v="smallBold" color={C.roseInk}>{t('uploadCouldNotReadThisFile')}</T>
                {'\n'}{t('uploadTheFileMayBeDamaged')}
              </T>
            </Notice>
          ) : null}
          {fileError === 'big' ? (
            <Notice tone="err">
              <T v="small" color={C.roseInk}>
                <T v="smallBold" color={C.roseInk}>{t('uploadFileIsTooLarge')}</T>
                {'\n'}{t('uploadTheLimitIsMbChoose')}
              </T>
            </Notice>
          ) : null}
          {fileError ? (
            <Row wrap>
              <Button kind="soft" label={t('uploadRecordAudioInstead')} icon="mic" onPress={() => updateDraft({ source: 'record' })} />
              <Button kind="ghost" label={t('uploadChooseAnotherFile')} icon="file" onPress={pickFile} />
            </Row>
          ) : null}
        </Stack>
      ) : null}

      {draft.source === 'record' ? <RecordPanel onDone={onRecorded} /> : null}

      {draft.source !== 'youtube' ? <T v="small" muted>{t('uploadAudioVideoAndMicrophoneRecordings')}</T> : null}
    </GlassCard>
  );

  const rangeCard = audio ? (
    <GlassCard style={[styles.panel, { borderColor: V13_DARK.accentBorder }]}>
      <T v="h3" accessibilityRole="header">{t('uploadSelectARangeToTranscribe')}</T>
      <T v="small"><T v="smallBold">{audio.name}</T>{t('uploadDuration', { v1: fmtTime(audio.dur) })}</T>
      <T v="small" muted>{audio.video
        ? t('uploadDragTheRangeHandlesOn')
        : t('uploadDragTheRangeHandlesOnDetail')}</T>
      {audio.dur > MAX_SEL ? <Notice tone="warn">{t('uploadAudioExceedsMinutesTheFirst', { v1: MAX_SEL / 60, v2: MAX_SEL / 60 })}</Notice> : null}
      <RangePicker key={audio.uri} uri={audio.uri} duration={audio.dur} video={!!audio.video} sel={draft.sel} onChange={(sel) => updateDraft({ sel })} />
    </GlassCard>
  ) : null;

  return (
    <RouteDialog title={t('btnUploadTop')} maxWidth={MAX_W_WORK} onClose={() => router.canGoBack() ? router.back() : router.replace('/')}>
      <TopBar safeTop maxWidth={isExpanded ? MAX_W_WORK : MAX_W_READ} title={t('btnUploadTop')} overline={project ? project.name : undefined} />
      <Screen dialog edges={['bottom']} maxWidth={isExpanded ? MAX_W_WORK : MAX_W_READ} footer={footer}>
        <Stepper current={current} />
        {audio || draft.audioHint ? (
          <Notice tone="info" icon="file">
            <Stack gap={S.sm}>
              <T v="small" color={C.primaryInk}>
                <T v="smallBold" color={C.primaryInk}>{t('uploadDraftInProgress')}</T>
                {draftSummary ? ` · ${draftSummary}` : ''}
              </T>
              <Row wrap>
                <Button
                  kind="ghost"
                  label={t('uploadClearDraftAndStartOver')}
                  disabled={reading || ytLoading}
                  onPress={() =>
                    confirmAction(t('uploadClearThisDraft'), t('uploadTheSelectedRangeAndSettings'), t('uploadClearDraft'), () => {
                      setFileError(null);
                      setYtError(null);
                      setYtBotCheck(false);
                      draftAudioKeyRef.current = null;
                      void clearPendingDraft().catch(() => undefined);
                      resetDraft(projectId ?? null);
                    }, 'danger')
                  }
                />
              </Row>
            </Stack>
          </Notice>
        ) : null}
        {project ? <Notice icon="folder">{t('uploadAddsANewSectionTo', { v1: project.name, v2: instrName })}</Notice> : null}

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
    </RouteDialog>
  );
}

const makeStyles = (C: Colors) => ({
  stepper: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, gap: S.sm },
  step: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minWidth: 0 },
  stepN: {
    width: 24, height: 24, borderRadius: 12, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line,
    alignItems: 'center' as const, justifyContent: 'center' as const, flexShrink: 0,
  },
  panel: { backgroundColor: V13_DARK.glassModal, gap: S.md },
  tabs: { flexDirection: 'row' as const, gap: 4, padding: 3, backgroundColor: V13_DARK.bgDeep, borderWidth: 1, borderColor: V13_DARK.border, borderRadius: V13_RADIUS.pill },
  tab: {
    flex: 1, minWidth: 0, minHeight: TOUCH, borderRadius: V13_RADIUS.pill,
    alignItems: 'center' as const, justifyContent: 'center' as const, gap: 3, padding: 4,
  },
  drop: {
    alignItems: 'center' as const, gap: S.md, padding: S.lg, borderRadius: R.lg, borderWidth: 1.5, borderStyle: 'dashed' as const,
    borderColor: V13_DARK.borderStrong, backgroundColor: V13_DARK.bgDeep, minHeight: TOUCH,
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
