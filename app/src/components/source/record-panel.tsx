import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Notice, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { fmtTime } from '@/lib/music';
import { C, S } from '@/theme/tokens';
import { readDuration, recordingName } from './source-utils';

const OPTS = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };
const BARS = 24;

export type Recording = { uri: string; dur: number; name: string };

/** Big mic button, timer and live level. Stopping hands the recording to onDone (whole clip selected by the parent). */
export function RecordPanel({ onDone }: { onDone: (r: Recording) => void }) {
  const recorder = useAudioRecorder(OPTS);
  const st = useAudioRecorderState(recorder, 120);
  const [denied, setDenied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setMsg(null);
    setDenied(false);
    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) { setDenied(true); return; }
      try { await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true }); } catch { /* web */ }
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      setMsg('เริ่มอัดไม่ได้ ลองปิดแอปอื่นที่ใช้ไมค์อยู่ แล้วกดใหม่');
    }
  };

  const stop = async () => {
    setBusy(true);
    const secs = st.durationMillis / 1000;
    try {
      await recorder.stop();
      try { await setAudioModeAsync({ allowsRecording: false }); } catch { /* web */ }
      const uri = recorder.uri;
      if (!uri || secs < 2) { setMsg('อัดสั้นเกินไป ลองอัดให้ยาวกว่า 2 วินาที'); return; }
      const dur = await readDuration(uri).catch(() => secs);
      onDone({ uri, dur, name: recordingName() });
    } catch {
      setMsg('บันทึกเสียงไม่สำเร็จ ลองอัดใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  };

  const level = st.isRecording && typeof st.metering === 'number' ? Math.max(0, Math.min(1, (st.metering + 60) / 60)) : 0;
  const lit = Math.round(level * BARS);

  return (
    <Stack gap={S.md}>
      <View style={{ alignItems: 'center', gap: S.md }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={st.isRecording ? 'หยุดอัด' : 'เริ่มอัดเสียง'}
          accessibilityState={{ busy }}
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
        <T v="numLg">{st.isRecording ? fmtTime(st.durationMillis / 1000) : 'พร้อมอัด'}</T>
        <T v="small" muted center>
          {st.isRecording ? 'กำลังอัด กดปุ่มอีกครั้งเมื่อจบ' : 'วางมือถือห่างพิณ 30–50 ซม. ในห้องเงียบ อัดได้ยาว แล้วเลือกช่วงทีหลัง'}
        </T>
      </View>
      {denied ? (
        <Notice tone="warn">
          <T v="small" color={C.amberInk}>
            <T v="smallBold" color={C.amberInk}>ใช้ไมค์ไม่ได้</T>
            {'\n'}แอปยังไม่ได้รับอนุญาตให้ใช้ไมค์ เปิดได้ที่ ตั้งค่าเครื่อง › แอป › ไมโครโฟน (บนเว็บ กดไอคอนกุญแจข้างช่องที่อยู่เว็บ แล้วเลือกอนุญาตไมค์) จากนั้นกดอัดใหม่ หรือเลือกไฟล์แทนก็ได้
          </T>
        </Notice>
      ) : null}
      {msg ? <Notice tone="warn">{msg}</Notice> : null}
      {denied || msg ? <Button kind="soft" label="ลองอัดอีกครั้ง" icon="mic" onPress={start} /> : null}
    </Stack>
  );
}

const styles = StyleSheet.create({
  mic: { width: 88, height: 88, borderRadius: 44, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  levels: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 40 },
  lv: { width: 5, borderRadius: 3 },
});
