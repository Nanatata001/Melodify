import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Switch, View } from 'react-native';

import { ServerCard } from '@/components/account/server-card';
import { LatencyControl } from '@/components/score/latency-control';
import { confirmAction } from '@/components/share/confirm';
import { getCommunityProfile, hasToken, type CommunityProfile } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Badge, Card, Divider, Notice, Row, Screen, Segmented, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { clearPendingDraft } from '@/state/persistence';
import { deleteAccountAndData, getState, recoverLegacyWorkspace, resetDraft, setShowVib, setState, useStore, wipeLocalData } from '@/state/store';
import { R, S, shadowsFor, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function CommunityRankCard() {
  const { C } = useTheme();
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
  const { C, mode, setMode } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    page: { maxWidth: 720, paddingTop: S.xxl, gap: S.lg },
    widePage: { maxWidth: 1064, paddingHorizontal: S.xxl },
    columns: { flexDirection: 'row', gap: S.xl, alignItems: 'flex-start' },
    group: { gap: S.lg },
    column: { flex: 1, minWidth: 0 },
    advanced: { paddingVertical: S.sm },
    advancedToggle: { flexDirection: 'row', alignItems: 'center', gap: S.sm, minHeight: TOUCH, paddingVertical: S.sm },
    backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 480, maxHeight: '85%', gap: S.md, padding: S.xl, backgroundColor: colors.surface, borderRadius: R.xl, ...shadowsFor(isDark).shadow2 },
    closeBtn: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
    privacyScroll: { maxHeight: 360 },
  }));
  const { contentWidth, isCompact } = useLayout({ hasNav: true });
  const wide = contentWidth >= 960;
  const user = useStore((s) => s.user);
  const legacyAvailable = useStore((s) => s.legacyAvailable);
  const serverBase = useStore((s) => s.serverBase);
  const tips = useStore((s) => s.tips);
  const showVib = useStore((s) => s.showVib);
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const wipeLocal = () =>
    confirmAction('ล้างข้อมูลในเครื่อง?', 'โปรเจกต์ ท่อน และไฟล์เสียงที่เก็บไว้ในเครื่องนี้จะถูกล้าง แต่บัญชีบนเซิร์ฟเวอร์จะยังคงอยู่', 'ล้างข้อมูลในเครื่อง', () => {
      void wipeLocalData()
        .then(() => clearPendingDraft().catch(() => undefined))
        .then(() => {
          resetDraft(null);
          setNote({ tone: 'ok', text: 'ล้างข้อมูลในเครื่องแล้ว' });
        });
    });

  const wipeAccount = () =>
    confirmAction('ลบบัญชีและข้อมูลทั้งหมด?', 'บัญชี โปรเจกต์ ท่อน โน้ต และลิงก์แชร์ทั้งหมดทั้งในเครื่องและบนเซิร์ฟเวอร์จะถูกลบถาวร กู้คืนไม่ได้', 'ลบบัญชีถาวร', () => {
      setDeleting(true);
      setNote(null);
      void deleteAccountAndData()
        .then(async (res) => {
          await clearPendingDraft().catch(() => undefined);
          resetDraft(null);
          setNote({
            tone: 'ok',
            text: res.status === 'pending'
              ? 'ส่งคำขอลบบัญชีแล้ว ระบบกำลังทยอยลบข้อมูลบนเซิร์ฟเวอร์ให้ครบถ้วน และล้างข้อมูลในเครื่องแล้ว'
              : 'ลบบัญชีและข้อมูลทั้งหมดแล้ว',
          });
        })
        .catch((e: unknown) => {
          setNote({ tone: 'err', text: e instanceof Error ? e.message : 'ลบบัญชีไม่สำเร็จ กรุณาลองอีกครั้ง' });
        })
        .finally(() => setDeleting(false));
    });

  return (
    <Screen hasNav contentStyle={[styles.page, wide && styles.widePage]}>
      <T v="h1" accessibilityRole="header">การตั้งค่า</T>
      {isCompact ? (
        <Button label={user ? "จัดการบัญชี" : "เข้าสู่ระบบ"} icon="user" kind="ghost" onPress={() => router.push('/sign-in')} />
      ) : null}
      {legacyAvailable && (!serverBase || user) ? (
        <Card>
          <T v="h3">กู้คืนงานเดิมในเครื่องนี้</T>
          <T v="small" muted>งานที่บันทึกก่อนปรับระบบบัญชียังอยู่ในเครื่อง แต่ไม่มีข้อมูลเจ้าของ กรุณาตรวจว่าคุณเป็นเจ้าของก่อนนำเข้า</T>
          <Button label="กู้คืนงานเดิม" kind="soft" onPress={() =>
            confirmAction('นำงานเดิมเข้าบัญชีนี้?', 'โปรดยืนยันว่าคุณเป็นเจ้าของงานเดิมบนเครื่องนี้ งานจะถูกนำเข้าในพื้นที่ที่ใช้อยู่', 'นำเข้างาน', () => {
              if (recoverLegacyWorkspace()) setNote({
                tone: 'ok',
                text: getState().legacyAvailable
                  ? 'นำเข้าโปรเจกต์แล้ว ร่างเดิมยังเก็บไว้ ให้ล้างร่างปัจจุบันก่อนกู้คืนร่างเดิม'
                  : 'นำเข้างานเดิมแล้ว',
              });
            })
          } />
        </Card>
      ) : null}
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}
      <CommunityRankCard />

      <View style={wide ? styles.columns : styles.group}>
        <View style={[styles.group, wide && styles.column]}>
          <Card>
            <T v="h3">การใช้งาน</T>
            <Stack gap={S.xs}>
              <T v="bodyBold">ธีมหน้าจอ</T>
              <T v="small" muted>ปรับโทนสีสว่างหรือมืดให้สบายตา</T>
              <Segmented
                label="ธีมหน้าจอ"
                value={mode}
                onChange={setMode}
                options={[
                  { key: 'system', label: 'ตามระบบ' },
                  { key: 'light', label: 'สว่าง' },
                  { key: 'dark', label: 'มืด' },
                ]}
              />
            </Stack>
            <Divider />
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
            {advanced ? <ServerCard embedded /> : null}
          </Card>

          <Card>
            <T v="h3">เกี่ยวกับ</T>
            <Row style={{ justifyContent: 'space-between' }}><T>เวอร์ชัน</T><T v="num" muted>1.0.0</T></Row>
            <Divider />
            <Pressable accessibilityRole="button" accessibilityLabel="เปิดนโยบายความเป็นส่วนตัว" onPress={() => setPrivacyOpen(true)}
              style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <T>นโยบายความเป็นส่วนตัว</T>
              <Icon name="right" color={C.muted} />
            </Pressable>
          </Card>

          <Card style={{ borderColor: C.roseSoft }}>
            <Stack gap={S.sm}>
              <T v="h3" color={C.roseInk}>ข้อมูลและบัญชี</T>
              <T v="small" muted>ล้างข้อมูลเฉพาะในเครื่อง หรือลบบัญชีและข้อมูลทั้งหมดบนเซิร์ฟเวอร์อย่างถาวร</T>
              <Button label="ล้างข้อมูลในเครื่อง" kind="soft" icon="trash" disabled={deleting} onPress={wipeLocal} />
              <Button label="ลบบัญชีและข้อมูลทั้งหมด" kind="danger" icon="trash" busy={deleting} disabled={deleting} onPress={wipeAccount} />
            </Stack>
          </Card>
        </View>
      </View>

      <Modal visible={privacyOpen} transparent animationType="fade" accessibilityLabel="นโยบายความเป็นส่วนตัว" onRequestClose={() => setPrivacyOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.dialog} accessibilityViewIsModal>
            <Row style={{ justifyContent: 'space-between', alignSelf: 'stretch' }}>
              <T v="h2" accessibilityRole="header">นโยบายความเป็นส่วนตัว</T>
              <Pressable accessibilityRole="button" accessibilityLabel="ปิดหน้าต่าง" onPress={() => setPrivacyOpen(false)} style={styles.closeBtn}>
                <Icon name="x" size={20} color={C.muted} />
              </Pressable>
            </Row>
            <ScrollView style={styles.privacyScroll} contentContainerStyle={{ gap: S.md }}>
              <Stack gap={S.xs}>
                <T v="bodyBold">1. การเก็บข้อมูลในเครื่อง</T>
                <T v="small" muted>
                  โปรเจกต์ ท่อนเพลง และโน้ตดนตรีของคุณจะถูกบันทึกไว้ในเครื่องนี้เป็นหลัก เพื่อให้ใช้งานและแก้ไขงานได้ต่อเนื่อง
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">2. การส่งเสียงไปประมวลผลตามความยินยอม</T>
                <T v="small" muted>
                  ไฟล์เสียงหรือเสียงที่อัดจะถูกส่งไปประมวลผลที่เซิร์ฟเวอร์ Melodify เฉพาะเมื่อคุณเลือกถอดโน้ตและยินยอมเท่านั้น
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">3. การเก็บเสียงชั่วคราว (สูงสุด 180 วัน)</T>
                <T v="small" muted>
                  หากคุณเลือกเก็บเสียงไว้กับท่อนเพลงหรือบัญชี ระบบอาจเก็บเสียงไว้สูงสุด 180 วัน เว้นแต่คุณจะลบออกก่อนกำหนด
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">4. ลิงก์แชร์สาธารณะ</T>
                <T v="small" muted>
                  ลิงก์แชร์สาธารณะจะเผยแพร่เฉพาะข้อมูลโน้ตดนตรีและชื่อผลงานเท่านั้น ไม่เปิดเผยไฟล์เสียงต้นฉบับหรืออีเมลของคุณ
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">5. การลบข้อมูลและบัญชี</T>
                <T v="small" muted>
                  คุณสามารถกด &ldquo;ล้างข้อมูลในเครื่อง&rdquo; เพื่อลบเฉพาะข้อมูลบนอุปกรณ์นี้ หรือกด &ldquo;ลบบัญชีและข้อมูลทั้งหมด&rdquo; ในหน้าการตั้งค่าเพื่อลบบัญชี งานบนคลาวด์ และเซสชันทั้งหมดอย่างถาวรได้ทุกเมื่อ
                </T>
              </Stack>
            </ScrollView>
            <Button label="ปิด" block onPress={() => setPrivacyOpen(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
