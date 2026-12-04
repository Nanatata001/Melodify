import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Badge, Card } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { sendsWholeFile } from '@/lib/transcribe';
import { updateDraft, useStore } from '@/state/store';
import { S, TOUCH, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function Check({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: React.ReactNode }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={onToggle} style={styles.check}>
      <View style={[styles.box, checked && { backgroundColor: C.primary, borderColor: C.primary }]}>
        {checked ? <Icon name="check" size={18} color={C.onPrimary} strokeWidth={2.6} /> : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/** Consent (required) and keep-audio (optional, off by default). */
export function ConsentCard() {
  const { C } = useTheme();
  const consent = useStore((s) => s.draft.consent);
  const storeAudio = useStore((s) => s.draft.storeAudio);
  const [who, setWho] = useState(false);

  return (
    <Card>
      <T v="h3" accessibilityRole="header">การใช้เสียงของคุณ</T>
      <Check checked={consent} onToggle={() => updateDraft({ consent: !consent })}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, alignItems: 'center' }}>
          <T v="bodyBold">{sendsWholeFile ? 'ยินยอมส่งไฟล์เสียงนี้ไปถอดโน้ต' : 'ยินยอมส่งเฉพาะช่วงที่เลือกไปถอดโน้ต'}</T>
          <Badge label="จำเป็น" tone="warn" />
        </View>
        <T v="small" muted>{sendsWholeFile
          ? 'บนมือถือ แอปส่งทั้งไฟล์ไปที่เซิร์ฟเวอร์ของโครงการ แล้วถอดเฉพาะช่วงที่เลือก ถ้าไม่ได้เลือกเก็บเสียง ไฟล์จะถูกลบหลังถอดเสร็จ ผลถอดและที่คุณแก้เก็บในประวัติของคุณจนกว่าจะลบ'
          : 'เสียงช่วงนี้จะถูกส่งไปที่เซิร์ฟเวอร์ของโครงการ ผลถอดและที่คุณแก้จะเก็บในประวัติของคุณจนกว่าจะลบ'}</T>
      </Check>
      <Check checked={storeAudio} onToggle={() => updateDraft({ storeAudio: !storeAudio })}>
        <T v="bodyBold">เก็บเสียงไว้ฟังภายหลัง (180 วัน)</T>
        <T v="small" muted>ไม่บังคับ เก็บไว้ 180 วันแล้วลบเอง ถ้าไม่เลือก เสียงจะถูกลบหลังถอดเสร็จ แต่โน้ตยังอยู่</T>
      </Check>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: who }}
        onPress={() => setWho((v) => !v)}
        style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T v="smallBold" color={C.primaryInk}>ใครเห็นเสียงนี้ และลบอย่างไร</T>
        <Icon name={who ? 'up' : 'down'} size={20} color={C.primaryInk} />
      </Pressable>
      {who ? (
        <T v="small" muted>
          ระหว่างทดสอบ ผู้ใช้ที่เชื่อมต่อเซิร์ฟเวอร์นี้ใช้บัญชีทดสอบร่วมกัน ผู้ดูแลเซิร์ฟเวอร์เข้าถึงข้อมูลได้
        </T>
      ) : null}
    </Card>
  );
}

const makeStyles = (C: Colors) => ({
  check: { flexDirection: 'row' as const, gap: S.md, alignItems: 'flex-start' as const, minHeight: TOUCH },
  box: {
    width: 26, height: 26, marginTop: 2, borderRadius: 8, borderWidth: 2, borderColor: C.lineInput,
    backgroundColor: C.surface, alignItems: 'center' as const, justifyContent: 'center' as const,
  },
});
