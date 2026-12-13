/**
 * Melody Studio v1.3 — In-Place Clip Transcription Modal
 *
 * Guarantees:
 * - Restricts instrument options to backend-supported 'phin' | 'guitar' (prevents 422).
 * - Uses valid profile tuning keys ("" | "yai" | "noi" | "standard").
 * - Includes required audio consent checkbox + 180-day storage checkbox with Demucs stem hint.
 * - Rolls back any newly added layer if transcription fails and stays in Studio with a clear error.
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  GlassBadge,
  GlassButton,
  GlassModal,
  GlassPill,
} from '@/components/v13/glass/primitives';
import {
  buildDemucsStemLayer,
  transcribeClipOnBackend,
} from '@/lib/v13/backend-bridge';
import {
  addV13Layer,
  removeV13Layer,
  setV13CompositionItems,
  updateActiveV13Project,
} from '@/state/v13-store';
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
  { key: '', label: 'อัตโนมัติ' },
  { key: 'yai', label: 'พิณลายใหญ่ (Am)' },
  { key: 'noi', label: 'พิณลายน้อย (Gm)' },
  { key: 'standard', label: 'กีตาร์มาตรฐาน' },
];

export function TranscribeClipModal({
  visible,
  clip,
  rollbackLayerId,
  onClose,
  onCompleted,
}: TranscribeClipModalProps) {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const [instrument, setInstrument] = useState<BackendInstrument>('phin');
  const [tuning, setTuning] = useState<BackendTuningKey>('');
  const [consentAudio, setConsentAudio] = useState(true);
  const [consentStoreAudio, setConsentStoreAudio] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (!clip?.uri) {
      setErrorText('คลิปนี้ไม่มีไฟล์เสียง กรุณานำเข้าไฟล์เสียงก่อนถอดโน้ต');
      return;
    }
    if (!consentAudio) {
      setErrorText('กรุณายืนยันการยินยอมส่งเสียงเพื่อถอดโน้ตก่อนดำเนินการ');
      return;
    }

    setBusy(true);
    setErrorText(null);
    setStatusText('กำลังส่งเสียงเข้าคิวถอดโน้ต...');

    try {
      const res = await transcribeClipOnBackend(
        {
          uri: clip.uri,
          fileName: clip.name || 'clip.wav',
          instrument,
          tuning,
          separation: 'auto',
          consentAudio,
          consentStoreAudio,
        },
        (st) => {
          setStatusText(st.step_th || `กำลังประมวลผล (${st.status})...`);
        },
      );

      updateActiveV13Project((p) => ({
        ...p,
        bpm: res.bpm,
        instrument,
        tuning: tuning || p.tuning,
        strings: instrument === 'guitar' ? 6 : 3,
        lastJobId: res.jobId,
        sourceAudioUri: res.sourceAudioUrl ?? clip.uri ?? p.sourceAudioUri,
        separatedAudioUri: res.separatedAudioUrl ?? p.separatedAudioUri,
      }));
      setV13CompositionItems(res.items);

      if (res.separatedAudioUrl) {
        const stemLayer = buildDemucsStemLayer(
          'เสียงแยกพิณ/กีตาร์ (Demucs)',
          res.separatedAudioUrl,
          clip.duration || 30,
          1,
        );
        addV13Layer(stemLayer);
      }

      setBusy(false);
      setStatusText(null);
      onCompleted?.();
      onClose();
    } catch (err) {
      // Rollback any newly added layer so no orphan layer remains in Studio
      if (rollbackLayerId) {
        removeV13Layer(rollbackLayerId, { recordUndo: false });
      }
      setBusy(false);
      setStatusText(null);
      setErrorText(err instanceof Error ? err.message : 'ถอดโน้ตไม่สำเร็จ');
    }
  };

  return (
    <GlassModal
      visible={visible}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="ยืนยันการถอดโน้ตจากคลิปในสตูดิโอ"
    >
      <View style={styles.body}>
        <Text style={[styles.clipLabel, { color: T.text }]}>
          {clip ? `คลิป: ${clip.name}` : 'ยังไม่ได้เลือกคลิป'}
        </Text>

        {/* Backend-supported instruments ONLY (phin | guitar) */}
        <View style={styles.section}>
          <Text style={[styles.label, { color: T.text2 }]}>เครื่องดนตรี</Text>
          <View style={styles.pillRow}>
            <GlassPill
              label="พิณ 3 สาย (Phin)"
              active={instrument === 'phin'}
              onPress={() => setInstrument('phin')}
            />
            <GlassPill
              label="กีตาร์ 6 สาย (Guitar)"
              active={instrument === 'guitar'}
              onPress={() => setInstrument('guitar')}
            />
          </View>
        </View>

        {/* Valid profile tuning keys */}
        <View style={styles.section}>
          <Text style={[styles.label, { color: T.text2 }]}>การตั้งสาย</Text>
          <View style={styles.pillRow}>
            {TUNING_OPTIONS.map((opt) => (
              <GlassPill
                key={opt.key || 'auto'}
                label={opt.label}
                active={tuning === opt.key}
                onPress={() => setTuning(opt.key)}
              />
            ))}
          </View>
        </View>

        {/* Consent checkboxes */}
        <View style={styles.section}>
          <GlassPill
            label={`${consentAudio ? '✓ ' : ''}ยินยอมส่งเสียงไปยังเซิร์ฟเวอร์เพื่อถอดโน้ต`}
            active={consentAudio}
            onPress={() => setConsentAudio((v) => !v)}
          />
          <GlassPill
            label={`${consentStoreAudio ? '✓ ' : ''}อนุญาตเก็บเสียงไว้ 180 วัน`}
            active={consentStoreAudio}
            onPress={() => setConsentStoreAudio((v) => !v)}
          />
          <Text style={[styles.hint, { color: T.text3 }]}>
            * ต้องเปิดอนุญาตเก็บเสียงไว้ชั่วคราวจึงจะโหลดแทร็กเสียงแยก (Demucs) กลับมาในสตูดิโอได้
          </Text>
        </View>

        {statusText ? <GlassBadge label={statusText} tone="accent" /> : null}
        {errorText ? <GlassBadge label={errorText} tone="danger" /> : null}

        <View style={styles.actions}>
          <View style={styles.flex}>
            <GlassButton
              variant="ghost"
              size="md"
              fullWidth
              label="ปิด"
              disabled={busy}
              onPress={onClose}
            />
          </View>
          <View style={styles.flex}>
            <GlassButton
              variant="primary"
              size="md"
              fullWidth
              label={busy ? 'กำลังถอดโน้ต...' : 'เริ่มถอดโน้ต'}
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
    fontWeight: '700',
  },
  section: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  hint: {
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
