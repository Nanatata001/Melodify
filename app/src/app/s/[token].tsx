import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { copyProjectToMine } from '@/components/share/copy-to-mine';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useStore } from '@/state/store';
import { C, S, TOUCH } from '@/theme/tokens';

export default function GuestShare() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const projects = useStore((s) => s.projects);
  const sections = useStore((s) => s.sections);
  const user = useStore((s) => s.user);
  const [needLogin, setNeedLogin] = useState(false);
  const [done, setDone] = useState(false);

  const project = Object.values(projects).find((p) => p.share.vis === 'link' && !!token && p.share.token === token);

  if (!project) {
    return (
      <Screen>
        <Stack style={{ alignItems: 'center', padding: S.xl, paddingTop: S.xxl * 2 }} gap={S.lg}>
          <Mascot size={110} mood="oops" />
          <T v="h2" center accessibilityRole="header">ลิงก์นี้ถูกยกเลิกแล้ว หรือไม่มีอยู่</T>
          <T muted center>เจ้าของอาจยกเลิกลิงก์ หรือลิงก์พิมพ์ไม่ครบ ขอลิงก์ใหม่จากคนที่ส่งมาได้</T>
          <Button label="ไปหน้าหลัก" onPress={() => router.replace('/')} />
        </Stack>
      </Screen>
    );
  }

  const secs = project.sectionIds.map((id) => sections[id]).filter(Boolean);

  const doCopy = () => {
    if (copyProjectToMine(project.id)) {
      setDone(true);
      setNeedLogin(false);
    }
  };
  const onCopy = () => {
    if (user) doCopy();
    else setNeedLogin(true);
  };
  return (
    <Screen>
      <Row gap={S.md}>
        <Mascot size={56} mood="happy" />
        <View style={{ flex: 1 }}>
          <T v="h2" numberOfLines={2} accessibilityRole="header">{project.name}</T>
          {/* mock: the store has no owner record, so the signed-in user's name stands in */}
          <T v="small" muted>แชร์โดย {user?.name ?? 'เจ้าของโปรเจกต์'} · ดู ฟัง และฝึกได้โดยไม่ต้องเข้าสู่ระบบ</T>
        </View>
      </Row>

      {done ? <Notice tone="ok">คัดลอกไปที่โปรเจกต์ของคุณแล้ว</Notice> : null}

      <Button label="คัดลอกไปแก้" icon="copy" big onPress={onCopy} />

      {needLogin ? (
        <Card>
          <T v="h3">เข้าสู่ระบบเพื่อคัดลอก</T>
          <T v="small" muted>ดูและฝึกได้เลยโดยไม่ต้องมีบัญชี แต่การคัดลอกไปแก้ต้องเข้าสู่ระบบ สำเนาจะเป็นของคุณ แก้ได้โดยไม่กระทบต้นฉบับ</T>
          <Row wrap>
            <Button label="ไปหน้าบัญชี" icon="user" onPress={() => router.push('/sign-in')} />
            <Button label="ไว้ทีหลัง" kind="ghost" onPress={() => setNeedLogin(false)} />
          </Row>
        </Card>
      ) : null}

      <T v="h3" accessibilityRole="header">ท่อนในโปรเจกต์ ({secs.length})</T>
      <Stack gap={S.sm}>
        {secs.map((s, i) => (
          <Pressable key={s.id} accessibilityRole="button" accessibilityLabel={`ฝึกท่อน ${s.name}`}
            onPress={() => router.push(`/section/${s.id}?guest=1&mode=practice`)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: S.md, minHeight: TOUCH + 12, padding: S.md, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, opacity: pressed ? 0.85 : 1 })}>
            <T v="num" color={C.primaryInk}>{i + 1}</T>
            <View style={{ flex: 1 }}>
              <T v="bodyBold">{s.name}</T>
              <T v="small" muted>{s.stored ? 'เสียงต้นฉบับ' : 'เสียงโน้ต'}</T>
            </View>
            <Icon name="right" color={C.muted} />
          </Pressable>
        ))}
      </Stack>
    </Screen>
  );
}
