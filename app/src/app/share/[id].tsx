import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, Share, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { confirmAction, shareUrl } from '@/components/share/confirm';
import { hasToken, publishCommunityProject, unpublishCommunityProject } from '@/lib/api';
import { newShareToken, updateProject, useStore } from '@/state/store';
import { C, R, S, TOUCH } from '@/theme/tokens';

function Option({ icon, title, hint, selected, disabled, badge, onPress }: {
  icon: IconName; title: string; hint: string; selected?: boolean; disabled?: boolean; badge?: string; onPress?: () => void;
}) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: !!selected, disabled: !!disabled }} onPress={onPress} disabled={disabled}
      style={{
        flexDirection: 'row', gap: S.md, alignItems: 'flex-start', minHeight: TOUCH, padding: S.md, borderRadius: R.md, borderWidth: 1.5,
        borderColor: selected ? C.primary : C.line, backgroundColor: selected ? C.primarySoft : C.surface, opacity: disabled ? 0.5 : 1,
      }}>
      <Icon name={icon} color={selected ? C.primaryInk : C.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Row><T v="bodyBold">{title}</T>{badge ? <Badge label={badge} /> : null}</Row>
        <T v="small" muted>{hint}</T>
      </View>
      {selected ? <Icon name="check" color={C.primary} /> : null}
    </Pressable>
  );
}

export default function ShareScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const project = useStore((s) => s.projects[id]);
  const sections = useStore((s) => s.sections);
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [rights, setRights] = useState(false);
  const [publicRights, setPublicRights] = useState(false);
  const [askingPublic, setAskingPublic] = useState(false);
  const [publicName, setPublicName] = useState(user?.name ?? '');
  const [asking, setAsking] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!project) {
    return (
      <Screen>
        <TopBar title="แชร์" />
        <Stack style={{ alignItems: 'center', padding: S.xl }}>
          <Mascot size={96} mood="oops" />
          <T v="h3" center>ไม่พบโปรเจกต์นี้</T>
          <Button label="ไปหน้าหลัก" onPress={() => router.replace('/')} />
        </Stack>
      </Screen>
    );
  }

  const { vis, token } = project.share;
  const isLink = vis === 'link' && !!token;
  const publicId = project.share.publicId ?? null;
  const isPublic = vis === 'public' && !!publicId;
  const url = token ? shareUrl(token) : '';
  const everShared = !!token || project.share.revokedTokens.length > 0;
  const withRevoked = [...project.share.revokedTokens, ...(token ? [token] : [])];

  const enable = () => {
    updateProject(project.id, { share: { ...project.share, vis: 'link', token: newShareToken(), publicId: null } });
    setAsking(false);
    setNote(null);
  };
  const setPrivate = async () => {
    setAsking(false);
    setAskingPublic(false);
    setPublicRights(false);
    if (isPublic && publicId) {
      try {
        await unpublishCommunityProject(publicId);
        updateProject(project.id, { share: { ...project.share, vis: 'private', publicId: null } });
        setNote('นำงานออกจากคลังสาธารณะแล้ว');
      } catch (error) {
        setNote(error instanceof Error ? error.message : 'นำออกจากคลังไม่สำเร็จ');
      }
      return;
    }
    if (!isLink) return;
    updateProject(project.id, { share: { vis: 'private', token: null, revokedTokens: withRevoked } });
    setNote('ปิดการแชร์แล้ว ลิงก์เดิมใช้ไม่ได้');
  };
  const chooseLink = async () => {
    if (isLink) return;
    setAskingPublic(false);
    setPublicRights(false);
    if (isPublic && publicId) {
      try {
        await unpublishCommunityProject(publicId);
        updateProject(project.id, { share: { ...project.share, vis: 'private', publicId: null } });
      } catch (error) {
        setNote(error instanceof Error ? error.message : 'เปลี่ยนระดับการแชร์ไม่สำเร็จ');
        return;
      }
    }
    if (everShared || rights) enable();
    else setAsking(true);
  };
  const makePublic = async () => {
    if (!serverBase) { setNote('ตั้งค่าเซิร์ฟเวอร์ก่อนใช้คลังสาธารณะ'); return; }
    if (!user || !hasToken()) { router.push({ pathname: '/sign-in', params: { from: `/share/${project.id}` } }); return; }
    if (!publicRights) { setNote('ยืนยันสิทธิ์เผยแพร่ก่อน'); return; }
    const publishable = project.sectionIds.map((sid) => sections[sid]).filter((section) => section && section.state !== 'none' && section.notes.length > 0);
    if (!publishable.length) { setNote('เพิ่มโน้ตอย่างน้อยหนึ่งท่อนก่อนเผยแพร่'); return; }
    setPublishing(true);
    setNote(null);
    try {
      const publication = await publishCommunityProject({
        client_project_id: project.id,
        title: project.name,
        instrument: project.instrument,
        display_name: (publicName.trim() || user.name).slice(0, 32),
        snapshot: {
          instrument: project.instrument,
          sections: publishable.map((section) => ({
            id: section.id, name: section.name, bpm: section.bpm, bars: section.bars,
            state: section.state, notes: section.notes,
          })),
        },
      });
      const revoked = isLink && token ? [...project.share.revokedTokens, token] : project.share.revokedTokens;
      updateProject(project.id, { share: { ...project.share, vis: 'public', token: null, revokedTokens: revoked, publicId: publication.id } });
      setPublicRights(false);
      setAskingPublic(false);
      setNote('เผยแพร่โน้ตในคลังสาธารณะแล้ว');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'เผยแพร่ไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      setPublishing(false);
    }
  };
  const revoke = () =>
    confirmAction('ยกเลิกลิงก์นี้?', 'คนที่มีลิงก์จะเปิดไม่ได้ทันที สำเนาที่คนอื่นคัดลอกไปแล้วจะยังเป็นของเขา', 'ยกเลิกลิงก์', () => {
      updateProject(project.id, { share: { vis: 'private', token: null, revokedTokens: withRevoked } });
      setNote('ยกเลิกลิงก์แล้ว');
    });
  const copy = async () => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(`https://${url}`);
        setNote('คัดลอกลิงก์แล้ว');
      } else {
        await Share.share({ message: `https://${url}` });
      }
    } catch {
      setNote('คัดลอกไม่สำเร็จ ลองกดค้างที่ลิงก์เพื่อคัดลอก');
    }
  };
  const send = async () => {
    try {
      await Share.share({ message: `ฟังและฝึก “${project.name}” ใน Melodify: https://${url}` });
    } catch {
      setNote('เปิดหน้าส่งต่อไม่ได้ ลองคัดลอกลิงก์แทน');
    }
  };

  const secs = project.sectionIds.map((sid) => sections[sid]).filter(Boolean);
  const publishableCount = secs.filter((section) => section.state !== 'none' && section.notes.length > 0).length;

  return (
    <Screen>
      <TopBar title={project.name} overline="แชร์" />
      <View style={{ paddingHorizontal: S.lg, gap: S.lg }}>
        {note ? <Notice tone={note.includes('ไม่') || note.includes('ต้อง') ? 'warn' : 'ok'}>{note}</Notice> : null}

        <Card>
          <T v="h3" accessibilityRole="header">ใครเห็นโปรเจกต์นี้</T>
          <View accessibilityRole="radiogroup" style={{ gap: S.sm }}>
            <Option icon="lock" title="ส่วนตัว" hint="เห็นเฉพาะคุณ" selected={!isLink && !isPublic && !asking && !askingPublic} onPress={() => void setPrivate()} />
            <Option icon="link" title="ทุกคนที่มีลิงก์" hint="ดู ฟัง และฝึกได้เหมือนคุณ ไม่ต้องเข้าสู่ระบบ ไม่ขึ้นในหน้าค้นหา" selected={isLink || asking} onPress={() => void chooseLink()} />
            <Option icon="compass" title="สาธารณะ" hint="ใครก็ค้นหา ดูโน้ต และฝึกต่อได้" badge="คลังชุมชน" selected={isPublic || askingPublic} onPress={() => { setAsking(false); setAskingPublic(true); }} />
          </View>

          {asking && !isLink ? (
            <Stack>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: rights }} onPress={() => setRights((v) => !v)}
                style={{ flexDirection: 'row', gap: S.md, alignItems: 'center', minHeight: TOUCH }}>
                <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: rights ? C.primary : C.lineInput, backgroundColor: rights ? C.primary : C.surface, alignItems: 'center', justifyContent: 'center' }}>
                  {rights ? <Icon name="check" size={18} color={C.onPrimary} /> : null}
                </View>
                <T v="small" style={{ flex: 1 }}>ฉันมีสิทธิ์แชร์เสียงนี้ หรือเป็นเสียงที่ฉันเล่นเอง</T>
              </Pressable>
              <Button label="สร้างลิงก์" icon="link" disabled={!rights} onPress={enable} />
            </Stack>
          ) : null}

          {askingPublic ? (
            <Stack>
              <T v="small" muted>จะเผยแพร่เฉพาะโน้ต/แท็บของ {publishableCount} ท่อน ไม่ส่งเสียงต้นฉบับหรืออีเมลของคุณ</T>
              <TextInput value={publicName || user?.name.slice(0, 32) || ''} onChangeText={setPublicName} maxLength={32} placeholder="ชื่อที่จะแสดงในคลัง" accessibilityLabel="ชื่อสาธารณะ"
                style={{ minHeight: TOUCH, borderWidth: 1, borderColor: C.lineInput, borderRadius: R.md, paddingHorizontal: S.md, color: C.ink }} />
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: publicRights }} onPress={() => setPublicRights((value) => !value)}
                style={{ flexDirection: 'row', gap: S.md, alignItems: 'center', minHeight: TOUCH }}>
                <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: publicRights ? C.primary : C.lineInput, backgroundColor: publicRights ? C.primary : C.surface, alignItems: 'center', justifyContent: 'center' }}>
                  {publicRights ? <Icon name="check" size={18} color={C.onPrimary} /> : null}
                </View>
                <T v="small" style={{ flex: 1 }}>ฉันมีสิทธิ์เผยแพร่โน้ต/แท็บนี้ และยืนยันให้แสดงในคลังสาธารณะ</T>
              </Pressable>
              <Button label={isPublic ? 'อัปเดตฉบับสาธารณะ' : 'เผยแพร่โน้ต'} icon="compass" busy={publishing} disabled={publishing || !(publicName.trim() || user?.name.trim())} onPress={() => void makePublic()} />
              <Button label="ยกเลิก" kind="ghost" disabled={publishing} onPress={() => { setAskingPublic(false); setPublicRights(false); }} />
            </Stack>
          ) : null}

          {isLink ? (
            <Stack>
              <View accessibilityLabel={`ลิงก์ ${url}`} style={{ padding: S.md, borderRadius: R.md, backgroundColor: C.surface2 }}>
                <T v="num" selectable>{url}</T>
              </View>
              <Row wrap>
                <Button label="คัดลอก" icon="copy" onPress={copy} />
                <Button label="ส่งต่อ" kind="soft" icon="share" onPress={send} />
                <Button label="ดูแบบที่ผู้รับเห็น" kind="ghost" icon="eye" onPress={() => router.push(`/s/${token}`)} />
              </Row>
            </Stack>
          ) : null}
        </Card>

        {isLink ? (
          <>
            <Card>
              <T v="h3" accessibilityRole="header">ผู้เปิดลิงก์ทำอะไรได้</T>
              {([
                [true, 'ดูโน้ตและแท็บทุกท่อน'],
                [true, 'ฟัง เล่นช้า และวนช่วง'],
                [true, 'คัดลอกไปแก้ในบัญชีของตัวเอง (ต้องเข้าสู่ระบบ)'],
                [false, 'แก้ต้นฉบับของคุณ'],
                [false, 'เห็นโปรเจกต์อื่นหรือข้อมูลบัญชีของคุณ'],
              ] as const).map(([y, t]) => (
                <Row key={t} gap={S.md}>
                  <Icon name={y ? 'check' : 'x'} size={20} color={y ? C.mintInk : C.roseInk} />
                  <T v="small" style={{ flex: 1 }}>{t}</T>
                </Row>
              ))}
            </Card>

            <Card>
              <T v="h3" accessibilityRole="header">เสียงที่ผู้รับได้ยิน</T>
              <T v="small" muted>ท่อนที่เก็บเสียงต้นฉบับไว้ ผู้รับจะได้ยินเสียงต้นฉบับ ท่อนอื่นจะเล่นเป็นเสียงโน้ต</T>
              {secs.map((s) => (
                <Row key={s.id} gap={S.md}>
                  <Icon name={s.stored ? 'headphones' : 'music'} size={20} color={s.stored ? C.mintInk : C.muted} />
                  <T v="small" style={{ flex: 1 }}>{s.name}: {s.stored ? 'เสียงต้นฉบับ' : 'เสียงโน้ต'}</T>
                </Row>
              ))}
            </Card>

            <Card>
              <T v="h3" accessibilityRole="header">ยกเลิกลิงก์</T>
              <T v="small" muted>ใช้เมื่อส่งผิดคน หรือไม่อยากให้ใครเปิดแล้ว สำเนาที่คนอื่นคัดลอกไปก่อนหน้าจะไม่ถูกลบ</T>
              <Button label="ยกเลิกลิงก์" kind="danger" icon="x" onPress={revoke} />
            </Card>
          </>
        ) : isPublic ? (
          <>
            <Card>
              <T v="h3">อยู่ในคลังสาธารณะ</T>
              <T v="small" muted>คนอื่นกดใจและเสนอแก้โน้ตเป็นจุด ๆ ได้ ข้อเสนอจะไม่เปลี่ยนฉบับนี้จนกว่าคุณจะยอมรับ</T>
              <Row wrap>
                <Button label="ดูหน้าสาธารณะ" icon="eye" onPress={() => router.push({ pathname: '/community/[id]', params: { id: publicId } })} />
                <Button label="อัปเดตฉบับสาธารณะ" kind="soft" icon="music" onPress={() => setAskingPublic(true)} />
                <Button label="นำออกจากคลัง" kind="danger" icon="lock" onPress={() => void setPrivate()} />
              </Row>
            </Card>
            <Card>
              <T v="h3">ข้อเสนอแก้โน้ต</T>
              <T v="small" muted>เปิดหน้าสาธารณะเพื่อดูและพิจารณาข้อเสนอจากชุมชน</T>
              <Button label="ตรวจข้อเสนอ" kind="soft" icon="flag" onPress={() => router.push({ pathname: '/community/[id]', params: { id: publicId } })} />
            </Card>
          </>
        ) : (
          <Notice icon="lock">โปรเจกต์ส่วนตัวไม่มีลิงก์ ไม่มีใครเห็นนอกจากคุณ</Notice>
        )}
      </View>
    </Screen>
  );
}
