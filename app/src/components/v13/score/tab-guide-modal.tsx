/**
 * Melody Studio v1.3 — Universal TAB & Thai Notation Reading Guide Modal
 * Ported from web/src/v13/tab-guide.ts for both 3-string Phin and 6-string Guitar.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { GlassBadge, GlassCard, GlassModal } from '@/components/v13/glass/primitives';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';

export interface TabGuideModalProps {
  visible: boolean;
  onClose: () => void;
  stringsCount?: number;
}

export function TabGuideModal({ visible, onClose, stringsCount = 3 }: TabGuideModalProps) {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const isGuitar = stringsCount >= 6;

  return (
    <GlassModal
      visible={visible}
      onClose={onClose}
      title="คู่มือวิธีอ่านแท็บสากล & โน้ตไทย 8 ห้อง"
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            1. วิธีนับสายและช่อง (เฟรต)
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            {isGuitar
              ? 'เส้นบนสุดคือ สาย 1 (เสียงแหลมสุด E4) ไล่ลงมาถึงเส้นล่างสุดคือ สาย 6 (E2)'
              : 'เส้นบนสุดคือ สาย 1 (เสียงแหลมสุด E4) · สาย 2 (A3) · เส้นล่างสุดคือ สาย 3 (E3)'}
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            • เลข 0 = ดีดสายเปล่า ไม่ต้องกดเฟรต{'\n'}
            • ตัวเลข 1, 2, 3... = กดที่ช่องเฟรตตามตัวเลขแล้วดีด
          </Text>
        </GlassCard>

        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            2. วิธีอ่านตารางโน้ตอักษรไทย 8 ห้อง
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            • 1 แถวมี 8 ห้องมาตรฐาน ห้องละ 4 จังหวะย่อย (1 2 3 4){'\n'}
            • จุด ( . ) = จังหวะว่างหรือลากเสียงต่อจากตัวโน้ตก่อนหน้า เช่น ...ม หรือ .ซ.ล{'\n'}
            • จุดบน ( ํ นิคหิต) = เสียงสูงขึ้น 1 อ็อกเทฟ · จุดล่าง ( ฺ พินทุ) = เสียงต่ำลง 1 อ็อกเทฟ{'\n'}
            • แตะที่ช่องโน้ตใดก็ได้ในตารางเพื่อฟังเสียงและแก้ไขได้ทันที
          </Text>
        </GlassCard>

        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            3. สัญลักษณ์เทคนิคสากล (Guitar Pro & พิณ)
          </Text>
          <View style={styles.symbolGrid}>
            <GlassBadge label="H = ตีขึ้น (Hammer-on)" tone="accent" />
            <GlassBadge label="P = ดึงลง (Pull-off)" tone="accent" />
            <GlassBadge label="~ = สั่นสาย (Vibrato)" tone="neutral" />
            <GlassBadge label="S / = รูดสาย (Slide)" tone="neutral" />
            <GlassBadge label="> = เน้นเสียง (Accent)" tone="warn" />
            <GlassBadge label="└ 6 ┘ = รัว 6 ตัว (Tuplet)" tone="ok" />
          </View>
        </GlassCard>

        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            4. การตั้งสายมาตรฐาน
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            • พิณลายใหญ่ (Am): สาย 1 = E4 · สาย 2 = A3 · สาย 3 = E3{'\n'}
            • พิณลายน้อย (Gm): สาย 1 = D4 · สาย 2 = G3 · สาย 3 = D3{'\n'}
            • พิณคีย์ Em: สาย 1 = E4 · สาย 2 = B3 · สาย 3 = E3{'\n'}
            • กีตาร์มาตรฐาน: E4 - B3 - G3 - D3 - A2 - E2
          </Text>
        </GlassCard>
      </ScrollView>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  scroll: {
    maxHeight: 420,
  },
  content: {
    gap: V13_SPACE.sm,
    paddingBottom: V13_SPACE.sm,
  },
  section: {
    gap: 6,
  },
  heading: {
    fontSize: 14,
    fontWeight: '700',
  },
  body: {
    fontSize: 13,
    lineHeight: 20,
  },
  symbolGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
});
