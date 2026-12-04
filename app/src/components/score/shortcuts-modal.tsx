import { useEffect } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { R, S, shadowsFor } from '@/theme/tokens';
import { useTheme, useThemedStyles, type Colors } from '@/theme/use-theme';

const SHORTCUTS: { section: string; items: { key: string; desc: string }[] }[] = [
  {
    section: 'ทั่วไป',
    items: [
      { key: 'Space', desc: 'เล่น / หยุดชั่วคราว' },
      { key: 'N', desc: 'จุดที่ควรตรวจถัดไป' },
      { key: 'Esc', desc: 'ยกเลิกการเลือกโน้ต / ปิดหน้าต่าง' },
      { key: '?', desc: 'เปิด / ปิดคีย์ลัด' },
    ],
  },
  {
    section: 'โหมดแก้ (เมื่อเลือกโน้ต)',
    items: [
      { key: '↑ / ↓', desc: 'ปรับระดับเสียง ±1 ครึ่งเสียง (หรือช่องกีตาร์ ±1)' },
      { key: '1–3 / 1–6', desc: 'ย้ายสาย' },
      { key: 'H / P', desc: 'ใส่หรือเอาออก ตีขึ้น (H) / ดึงลง (P)' },
      { key: 'T', desc: 'ใส่/ถอด กรอปิ๊ก (Tremolo)' },
      { key: '[ / ]', desc: 'เลื่อนจังหวะ ±0.5 จังหวะ' },
      { key: 'Delete / Backspace', desc: 'ลบโน้ตที่เลือก' },
      { key: 'Ctrl/Cmd + Z', desc: 'ย้อนกลับ' },
      { key: 'Ctrl/Cmd + Shift + Z / Ctrl + Y', desc: 'ทำซ้ำ' },
    ],
  },
];

export function ShortcutsModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, onClose]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="ปิดหน้าต่างคีย์ลัด" />
        <View style={styles.card} accessibilityViewIsModal accessibilityLabel="คีย์ลัดแป้นพิมพ์">
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="h2">คีย์ลัดแป้นพิมพ์</T>
            <Button label="ปิด" kind="ghost" onPress={onClose} />
          </Row>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <Stack gap={S.md}>
              {SHORTCUTS.map((group) => (
                <Stack key={group.section} gap={S.xs}>
                  <T v="label" muted>{group.section}</T>
                  {group.items.map((item) => (
                    <Row key={item.key} gap={S.sm} style={styles.row}>
                      <View style={styles.kbd}>
                        <T v="smallBold" color={C.primaryInk}>{item.key}</T>
                      </View>
                      <T v="small" style={styles.desc}>{item.desc}</T>
                    </Row>
                  ))}
                </Stack>
              ))}
            </Stack>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (C: Colors, isDark: boolean) => ({
  backdrop: {
    flex: 1,
    backgroundColor: C.scrim,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: S.lg,
  },
  card: {
    width: '100%' as const,
    maxWidth: 480,
    maxHeight: '85%' as const,
    backgroundColor: C.surface,
    borderRadius: R.lg,
    borderWidth: 1,
    borderColor: C.line,
    padding: S.lg,
    gap: S.md,
    ...shadowsFor(isDark).shadow2,
  },
  scroll: {
    flexGrow: 0,
  },
  content: {
    paddingBottom: S.xs,
  },
  row: {
    justifyContent: 'space-between' as const,
    paddingVertical: S.xs,
    borderBottomWidth: 1,
    borderBottomColor: C.surface2,
  },
  kbd: {
    backgroundColor: C.primarySoft,
    borderRadius: R.sm,
    paddingHorizontal: S.sm,
    paddingVertical: 4,
  },
  desc: {
    flex: 1,
    textAlign: 'right' as const,
  },
});
