import { useI18n } from '@/lib/v13/i18n';
import { AudioModule, RecordingPresets, createAudioPlayer, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Notice, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { fmtTime } from '@/lib/music';
import { S, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';
import { readDuration, recordingName } from './source-utils';

const { HIGH_QUALITY } = RecordingPresets;
// Web: .ogg where the browser records it (Firefox, whose .webm has no length and cannot be sought), else the browser's own choice.
const OPTS = { ...HIGH_QUALITY, web: { ...HIGH_QUALITY.web, mimeType: 'audio/ogg' }, isMeteringEnabled: true };
const BARS = 24;

export type Recording = { uri: string; dur: number; name: string };

/** Big mic button, timer, live level, and preview step before applying the recording. */
export function RecordPanel({ onDone }: { onDone: (r: Recording) => void }) {
  const { t, lang } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const recorder = useAudioRecorder(OPTS);
  const st = useAudioRecorderState(recorder, 120);
  const [denied, setDenied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Recording | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const previewPlayerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPreview = () => {
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    try { previewPlayerRef.current?.pause(); } catch { /* already paused */ }
    setPreviewPlaying(false);
  };

  const releasePreview = () => {
    stopPreview();
    try { previewPlayerRef.current?.release(); } catch { /* already released */ }
    previewPlayerRef.current = null;
  };

  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    // expo-audio leaves the microphone on when the page goes away while recording.
    return () => {
      gone.current = true;
      try { if (recorder.isRecording) void recorder.stop().catch(() => undefined); } catch { /* released with the panel (native) */ }
    };
  }, [recorder]);

  useEffect(() => () => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    try { previewPlayerRef.current?.pause(); } catch { /* already paused */ }
    try { previewPlayerRef.current?.release(); } catch { /* already released */ }
    previewPlayerRef.current = null;
  }, []);

  const start = async () => {
    setMsg(null);
    setDenied(false);
    releasePreview();
    setPending(null);
    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) { setDenied(true); return; }
      if (gone.current) return;
      try { await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true }); } catch { /* web */ }
      await recorder.prepareToRecordAsync();
      recorder.record();
      if (gone.current) await recorder.stop();
    } catch {
      setMsg('recStartError');
    }
  };

  const stop = async () => {
    setBusy(true);
    const secs = st.durationMillis / 1000;
    try {
      await recorder.stop();
      try { await setAudioModeAsync({ allowsRecording: false }); } catch { /* web */ }
      const uri = recorder.uri;
      if (!uri || secs < 2) { setMsg('recShort'); return; }
      const dur = await readDuration(uri).catch(() => secs);
      releasePreview();
      setPending({ uri, dur, name: recordingName(lang, t('recName')) });
    } catch {
      setMsg('recError');
    } finally {
      setBusy(false);
    }
  };

  const togglePreview = async () => {
    if (!pending) return;
    if (previewPlaying) {
      stopPreview();
      return;
    }
    try {
      if (!previewPlayerRef.current) {
        previewPlayerRef.current = createAudioPlayer({ uri: pending.uri });
      }
      try { await setAudioModeAsync({ playsInSilentMode: true }); } catch { /* web */ }
      await previewPlayerRef.current.seekTo(0);
      previewPlayerRef.current.play();
      setPreviewPlaying(true);
      previewTimerRef.current = setTimeout(stopPreview, pending.dur * 1000);
    } catch {
      setPreviewPlaying(false);
    }
  };

  const useRecording = () => {
    if (!pending) return;
    const chosen = pending;
    releasePreview();
    setPending(null);
    onDone(chosen);
  };

  const retryRecording = () => {
    releasePreview();
    setPending(null);
    setMsg(null);
  };

  const level = st.isRecording && typeof st.metering === 'number' ? Math.max(0, Math.min(1, (st.metering + 60) / 60)) : 0;
  const lit = Math.round(level * BARS);

  if (pending) {
    return (
      <Stack gap={S.md}>
        <View style={{ alignItems: 'center', gap: S.xs }}>
          <T v="label" muted>{t('recPreview')}</T>
          <T v="numLg">{fmtTime(pending.dur)}</T>
          <T v="small" muted center>{t('recReadyHint', { time: fmtTime(pending.dur) })}</T>
        </View>
        <Row wrap style={{ justifyContent: 'center' }}>
          <Button
            kind="soft"
            icon={previewPlaying ? 'pause' : 'headphones'}
            label={previewPlaying ? t('rangeStop') : t('recListen')}
            onPress={togglePreview}
          />
          <Button
            kind="primary"
            icon="check"
            label={t('recUse')}
            onPress={useRecording}
          />
          <Button
            kind="ghost"
            icon="mic"
            label={t('recAgain')}
            onPress={retryRecording}
          />
        </Row>
      </Stack>
    );
  }

  return (
    <Stack gap={S.md}>
      <View style={{ alignItems: 'center', gap: S.md }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={st.isRecording ? t('recStop') : t('recStart')}
          aria-busy={busy}
          disabled={busy}
          onPress={st.isRecording ? stop : start}
          style={({ pressed }) => [styles.mic, st.isRecording && { backgroundColor: C.roseInk }, pressed && { opacity: 0.85 }]}>
          <Icon name={st.isRecording ? 'pause' : 'mic'} size={36} color={C.onPrimary} />
        </Pressable>
        <View style={styles.levels} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: BARS }, (_, i) => (
            <View key={i} style={[styles.lv, { height: 8 + (i % 6) * 5, backgroundColor: i < lit ? C.mint : C.line }]} />
          ))}
        </View>
        <T v="numLg">{st.isRecording ? fmtTime(st.durationMillis / 1000) : t('recReady')}</T>
        <T v="small" muted center>
          {st.isRecording ? t('recActive') : t('recHint')}
        </T>
      </View>
      {denied ? (
        <Notice tone="warn">
          <T v="small" color={C.amberInk}>
            <T v="smallBold" color={C.amberInk}>{t('recDenied')}</T>
            {'\n'}{t('recPermission')}
          </T>
        </Notice>
      ) : null}
      {msg ? <Notice tone="warn">{t(msg)}</Notice> : null}
      {denied || msg ? <Button kind="soft" label={t('recRetry')} icon="mic" onPress={start} /> : null}
    </Stack>
  );
}

const makeStyles = (C: Colors) => ({
  mic: { width: 88, height: 88, borderRadius: 44, backgroundColor: C.primary, alignItems: 'center' as const, justifyContent: 'center' as const },
  levels: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 3, height: 40 },
  lv: { width: 5, borderRadius: 3 },
});
