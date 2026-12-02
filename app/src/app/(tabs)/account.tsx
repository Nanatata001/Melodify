import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';

import { ServerCard } from '@/components/account/server-card';
import { LatencyControl } from '@/components/score/latency-control';
import { confirmAction } from '@/components/share/confirm';
import { getCommunityProfile, hasToken, type CommunityProfile } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Badge, Card, Divider, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { getState, recoverLegacyWorkspace, resetDraft, setShowVib, setState, useStore, wipeEverything } from '@/state/store';
import { SIDEBAR_MIN_WIDTH } from '@/theme/layout';
import { C, S, TOUCH } from '@/theme/tokens';

function CommunityRankCard() {
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [profile, setProfile] = useState<CommunityProfile | null>(null);
  const [loadedFor, setLoadedFor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const key = user && serverBase ? `${serverBase}:${user.email}` : '';

  useEffect(() => {
    if (!key || !hasToken()) return;
    let active = true;
    getCommunityProfile().then((result) => {
      if (!active) return;
      setProfile(result);
      setError(null);
      setLoadedFor(key);
    }).catch((e: unknown) => {
      if (!active) return;
      setError(e instanceof Error ? e.message : 'โหลดแรงก์ไม่สำเร็จ');
      setLoadedFor(key);
    });
    return () => { active = false; };
  }, [key]);

  if (!user || !serverBase) return null;
  if (!hasToken()) return (
    <Card>
      <T v="h3">แรงก์ชุมชน</T>
      <T v="small" muted>เข้าสู่ระบบเพื่อดูระดับการมีส่วนร่วมของคุณ</T>
      <Button label="เข้าสู่ระบบ" kind="soft" icon="user" onPress={() => router.push('/sign-in')} />
    </Card>
  );
  return (
    <Card>
      <T v="h3">แรงก์ชุมชน</T>
      {loadedFor !== key ? <T v="small" muted>กำลังโหลดแรงก์…</T> : error ? <Notice tone="warn">{error}</Notice> : profile ? (
        <>
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="h2" color={C.primaryInk}>{profile.rank.name}</T>
            <Badge label={`ระดับ ${profile.rank.level} / 5`} />
          </Row>
          <T v="small" muted>ข้อเสนอที่เจ้าของผลงานรับแล้ว {profile.rank.accepted_edits} รายการ · แรงก์สะท้อนการมีส่วนร่วม ไม่ได้รับรองความถูกต้องของโน้ต</T>
          {profile.rank.next ? <T v="label" color={C.primaryInk}>อีก {profile.rank.next.accepted_edits - profile.rank.accepted_edits} ข้อเสนอที่ถูกรับ เพื่อขึ้น {profile.rank.next.name}</T> : <T v="label" color={C.mintInk}>ถึงแรงก์สูงสุดแล้ว</T>}
        </>
      ) : null}
    </Card>
  );
}

export default function Account() {
  const { width } = useWindowDimensions();
  const wide = width >= 1180;
  const user = useStore((s) => s.user);
  const legacyAvailable = useStore((s) => s.legacyAvailable);
  const serverBase = useStore((s) => s.serverBase);
  const tips = useStore((s) => s.tips);
  const showVib = useStore((s) => s.showVib);
  const [note, setNote] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  const wipe = () =>
    confirmAction('ลบงานทั้งหมดและบัญชี?', 'โปรเจกต์ ท่อน และลิงก์แชร์ทั้งหมดจะหายไป และกู้คืนไม่ได้', 'ลบทั้งหมด', () => {
      void wipeEverything().then(() => {
        resetDraft(null);
        setNote('ลบงานทั้งหมดแล้ว');
      });
    });

  return (
    <Screen contentStyle={[styles.page, wide && styles.widePage]}>
      <T v="h1" accessibilityRole="header">การตั้งค่า</T>
      {width < SIDEBAR_MIN_WIDTH ? (
        <Button label={user ? "จัดการบัญชี" : "เข้าสู่ระบบ"} icon="user" kind="ghost" onPress={() => router.push('/sign-in')} />
      ) : null}
      {legacyAvailable && (!serverBase || user) ? (
        <Card>
          <T v="h3">กู้คืนงานเดิมในเครื่องนี้</T>
          <T v="small" muted>งานที่บันทึกก่อนปรับระบบบัญชียังอยู่ในเครื่อง แต่ไม่มีข้อมูลเจ้าของ กรุณาตรวจว่าคุณเป็นเจ้าของก่อนนำเข้า</T>
          <Button label="กู้คืนงานเดิม" kind="soft" onPress={() =>
            confirmAction('นำงานเดิมเข้าบัญชีนี้?', 'โปรดยืนยันว่าคุณเป็นเจ้าของงานเดิมบนเครื่องนี้ งานจะถูกนำเข้าในพื้นที่ที่ใช้อยู่', 'นำเข้างาน', () => {
              if (recoverLegacyWorkspace()) setNote(
                getState().legacyAvailable
                  ? 'นำเข้าโปรเจกต์แล้ว ร่างเดิมยังเก็บไว้ ให้ล้างร่างปัจจุบันก่อนกู้คืนร่างเดิม'
                  : 'นำเข้างานเดิมแล้ว',
              );
            })
          } />
        </Card>
      ) : null}
      {note ? <Notice tone="ok">{note}</Notice> : null}
      <CommunityRankCard />

      <View style={wide ? styles.columns : styles.group}>
        <View style={[styles.group, wide && styles.column]}>
          <Card>
            <T v="h3">การใช้งาน</T>
            <Row style={{ minHeight: TOUCH, justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <T v="bodyBold">คำแนะนำการใช้งาน</T>
                <T v="small" muted>แสดงเคล็ดลับสั้น ๆ ตอนใช้ครั้งแรก</T>
              </View>
              <Switch value={tips} onValueChange={(v) => setState({ tips: v })} accessibilityLabel="เปิดหรือปิดคำแนะนำการใช้งาน"
                trackColor={{ true: C.primaryInk, false: C.lineStrong }} thumbColor={C.surface}
                {...(Platform.OS === 'web' ? { activeThumbColor: C.surface } : {})} />
            </Row>
            <Row style={{ minHeight: TOUCH, justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <T v="bodyBold">แสดงสั่นสาย (ทดลอง)</T>
                <T v="small" muted>เส้นหยักสีเทาเหนือโน้ตที่ AI ได้ยินว่าสั่นสาย</T>
              </View>
              <Switch value={showVib} onValueChange={setShowVib} accessibilityLabel="เปิดหรือปิดการแสดงสั่นสาย"
                trackColor={{ true: C.primaryInk, false: C.lineStrong }} thumbColor={C.surface}
                {...(Platform.OS === 'web' ? { activeThumbColor: C.surface } : {})} />
            </Row>
            <Divider />
            <T v="bodyBold">ปรับให้ตรงเสียง</T>
            <LatencyControl />
          </Card>

        </View>
        <View style={[styles.group, wide && styles.column]}>
          <Card style={styles.advanced}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} aria-expanded={advanced}
              onPress={() => setAdvanced((open) => !open)} style={styles.advancedToggle}>
              <View style={{ flex: 1 }}>
                <T v="bodyBold">ตั้งค่าขั้นสูง</T>
                <T v="small" muted>เซิร์ฟเวอร์ถอดเสียงและโหมดสาธิต</T>
              </View>
              <Icon name={advanced ? 'up' : 'down'} color={C.muted} size={20} />
            </Pressable>
            {advanced ? <ServerCard /> : null}
          </Card>

          <Card>
            <T v="h3">เกี่ยวกับ</T>
            <Row style={{ justifyContent: 'space-between' }}><T>เวอร์ชัน</T><T v="num" muted>1.0.0</T></Row>
            <Divider />
            <Pressable accessibilityRole="link" style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <T>นโยบายความเป็นส่วนตัว</T>
              <Icon name="right" color={C.muted} />
            </Pressable>
          </Card>

          <Card style={{ borderColor: C.roseSoft }}>
            <Stack gap={S.sm}>
              <T v="h3" color={C.roseInk}>ลบข้อมูล</T>
              <T v="small" muted>ลบโปรเจกต์ ท่อน และลิงก์แชร์ทั้งหมด กู้คืนไม่ได้</T>
              <Button label="ลบงานทั้งหมดและบัญชี" kind="danger" icon="trash" onPress={wipe} />
            </Stack>
          </Card>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { maxWidth: 720, paddingTop: S.xxl, gap: S.lg },
  widePage: { maxWidth: 1064, paddingHorizontal: S.xxl },
  columns: { flexDirection: 'row', gap: S.xl, alignItems: 'flex-start' },
  group: { gap: S.lg },
  column: { flex: 1, minWidth: 0 },
  advanced: { paddingVertical: S.sm },
  advancedToggle: { flexDirection: 'row', alignItems: 'center', gap: S.sm, minHeight: TOUCH, paddingVertical: S.sm },
});
