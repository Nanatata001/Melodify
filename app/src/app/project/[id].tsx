import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';

import { Coach, MetaRow, StateBadge, confirmAction } from '@/components/project/common';
import { BackupProjectControl } from '@/components/project/cloud-backup-controls';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { CLOUD_BACKUP_ENABLED } from '@/lib/cloud-backup';
import { fmtTime, speedLabel } from '@/lib/music';
import { moveSection, removeProject, removeSection, updateProject, updateSection, useStore, type Section, hideTip } from '@/state/store';
import { C, F, MAX_W, R, S, TOUCH } from '@/theme/tokens';

function NameInput({ value, onSave, onCancel, label }: { value: string; onSave: (v: string) => void; onCancel: () => void; label: string }) {
  const [v, setV] = useState(value);
  const save = () => (v.trim() ? onSave(v.trim()) : onCancel());
  return (
    <Row gap={S.sm}>
      <TextInput
        value={v}
        onChangeText={setV}
        autoFocus
        selectTextOnFocus
        accessibilityLabel={label}
        returnKeyType="done"
        onSubmitEditing={save}
        style={{ flex: 1, minHeight: TOUCH, borderRadius: R.md, borderWidth: 1.5, borderColor: C.primary, backgroundColor: C.surface, paddingHorizontal: S.md, fontFamily: F.regular, fontSize: 16, color: C.ink }}
      />
      <Button label="บันทึก" onPress={save} />
      <IconButton icon="x" label="ยกเลิก" onPress={onCancel} />
    </Row>
  );
}

function SectionRow({ sec, index, count }: { sec: Section; index: number; count: number }) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const range = sec.b > sec.a ? `${fmtTime(sec.a)}–${fmtTime(sec.b)} (${Math.round(sec.b - sec.a)} วิ)` : null;

  return (
    <Card style={{ gap: S.sm }}>
      {renaming ? (
        <NameInput label="ชื่อท่อน" value={sec.name} onCancel={() => setRenaming(false)}
          onSave={(n) => { updateSection(sec.id, { name: n }); setRenaming(false); setMenu(false); }} />
      ) : (
        <Row gap={S.md}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
            <T v="num" color={C.primaryInk}>{index + 1}</T>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <T v="bodyBold" numberOfLines={1}>{sec.name}</T>
            <MetaRow>
              {range ? <T v="num" muted>{range}</T> : null}
              <StateBadge state={sec.state} />
              {sec.state !== 'none' ? (
                <Row gap={4}><Icon name="gauge" size={14} color={C.muted} /><T v="small" muted>{speedLabel(sec.practice.speed)}</T></Row>
              ) : null}
            </MetaRow>
          </View>
          <Button kind="soft" label={sec.state === 'none' ? 'ถอด' : 'เปิด'} onPress={() => router.push(`/section/${sec.id}`)} />
          <IconButton icon="more" label={`ตัวเลือกของ ${sec.name}`} onPress={() => setMenu((m) => !m)} />
        </Row>
      )}
      {sec.state === 'exp' && !renaming ? (
        <Notice tone="warn">เสียงของท่อนนี้ถูกลบแล้ว โน้ตและการแก้ยังอยู่ครบ ฟังได้ด้วยเสียงสังเคราะห์จากโน้ต</Notice>
      ) : null}
      {menu && !renaming ? (
        <Row gap={S.sm} wrap>
          <Button kind="soft" icon="up" label="เลื่อนขึ้น" disabled={index === 0} onPress={() => moveSection(sec.id, -1)} />
          <Button kind="soft" icon="down" label="เลื่อนลง" disabled={index === count - 1} onPress={() => moveSection(sec.id, 1)} />
          <Button kind="soft" icon="pen" label="เปลี่ยนชื่อ" onPress={() => setRenaming(true)} />
          <Button kind="danger" icon="trash" label="ลบ"
            onPress={() => confirmAction(`ลบท่อน “${sec.name}”?`, 'โน้ตและการตั้งค่าของท่อนนี้จะหายไป ย้อนกลับไม่ได้', 'ลบท่อน', () => removeSection(sec.id))} />
        </Row>
      ) : null}
    </Card>
  );
}

export default function ProjectDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const project = useStore((s) => s.projects[id]);
  const sectionsMap = useStore((s) => s.sections);
  const tips = useStore((s) => s.tips);
  const [renaming, setRenaming] = useState(false);
  const coachOff = useStore((s) => !!s.hiddenTips['project']);

  const secs = useMemo(
    () => (project ? project.sectionIds.map((sid) => sectionsMap[sid]).filter((s): s is Section => !!s) : []),
    [project, sectionsMap],
  );
  const used = useMemo(() => secs.reduce((t, s) => t + Math.max(0, s.b - s.a), 0), [secs]);

  if (!project) {
    return (
      <Screen>
        <T v="h2">ไม่พบโปรเจกต์นี้</T>
        <Button label="กลับหน้าโปรเจกต์" onPress={() => router.replace('/projects')} />
      </Screen>
    );
  }

  const songLen = project.songLen > 0 ? project.songLen : Math.max(1, ...secs.map((s) => s.b));
  const placed = secs.filter((s) => s.b > s.a);
  const addSec = () => {
    router.push(`/new?projectId=${project.id}`);
  };

  return (
    <Screen
      scroll={false}
      footer={<Button big block icon="plus" label="เพิ่มท่อน" onPress={addSec} />}
      contentStyle={{ padding: 0, gap: 0, flex: 1 }}>
      <TopBar
        title={project.name}
        overline="โปรเจกต์"
        right={renaming ? null : (
          <Row gap={S.xs}>
            <IconButton icon="pen" label="เปลี่ยนชื่อ" onPress={() => setRenaming(true)} />
            <Button kind="soft" icon="share" label="แชร์" onPress={() => router.push(`/share/${project.id}`)} />
          </Row>
        )}
      />
      <ScrollBody>
        {renaming ? (
          <NameInput label="ชื่อโปรเจกต์" value={project.name} onCancel={() => setRenaming(false)}
            onSave={(n) => { updateProject(project.id, { name: n }); setRenaming(false); }} />
        ) : null}

        <T v="small" muted>
          {secs.length} ท่อน{project.songLen > 0 ? ` · ถอดแล้ว ${fmtTime(used)} จากเพลงยาว ${fmtTime(project.songLen)}` : ''}
        </T>

        {placed.length > 0 ? (
          <View accessible accessibilityRole="image"
            accessibilityLabel={`ตำแหน่งท่อนในเพลง: ${placed.map((s) => `${s.name} ${fmtTime(s.a)} ถึง ${fmtTime(s.b)}`).join(', ')}`}
            style={{ height: 36, borderRadius: R.md, backgroundColor: C.surface2, overflow: 'hidden' }}>
            {placed.map((s) => (
              <View key={s.id} style={{
                position: 'absolute', top: 0, bottom: 0, left: `${(s.a / songLen) * 100}%`, width: `${((s.b - s.a) / songLen) * 100}%`,
                backgroundColor: s.state === 'exp' ? C.amberSoft : s.state === 'none' ? C.surface : C.primary,
                borderWidth: 1, borderColor: C.surface2, justifyContent: 'center', paddingHorizontal: 4,
              }}>
                <T v="label" numberOfLines={1} color={s.state === 'exp' ? C.amberInk : s.state === 'none' ? C.muted : C.onPrimary}>{s.name}</T>
              </View>
            ))}
          </View>
        ) : null}

        {tips && !coachOff ? (
          <Coach onDismiss={() => hideTip('project')}>แบ่งเพลงเป็นท่อนยาวเท่าไรก็ได้ ตั้งชื่อให้จำง่าย แล้วฝึกทีละท่อน ความเร็วและช่วงวนจะจำแยกแต่ละท่อน</Coach>
        ) : null}

        {secs.length === 0 ? (
          <T v="small" muted center>ยังไม่มีท่อน กดเพิ่มท่อนเพื่อเริ่มถอดลาย</T>
        ) : (
          <Stack gap={S.sm}>
            {secs.map((s, i) => <SectionRow key={s.id} sec={s} index={i} count={secs.length} />)}
          </Stack>
        )}
        <BackupProjectControl id={project.id} />
        <Button kind="danger" icon="trash" label="ลบโปรเจกต์"
          onPress={() => confirmAction(`ลบโปรเจกต์ “${project.name}”?`, CLOUD_BACKUP_ENABLED
            ? 'โปรเจกต์และทุกท่อนจะถูกลบออกจากอุปกรณ์นี้ และกู้คืนบนอุปกรณ์นี้ไม่ได้ งานที่เผยแพร่บนเซิร์ฟเวอร์จะไม่ถูกลบ ข้อมูลสำรองบนคลาวด์จะไม่ถูกลบด้วย และจะกลับมาหากกู้คืนจากคลาวด์'
            : 'โปรเจกต์และทุกท่อนจะถูกลบออกจากอุปกรณ์นี้ และกู้คืนไม่ได้ งานที่เผยแพร่บนเซิร์ฟเวอร์จะไม่ถูกลบ', 'ลบโปรเจกต์', () => { removeProject(project.id); router.replace('/projects'); })} />
      </ScrollBody>
    </Screen>
  );
}

function ScrollBody({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: S.xl }}>
      <View style={{ width: '100%', maxWidth: MAX_W, alignSelf: 'center', padding: S.lg, gap: S.lg }}>{children}</View>
    </ScrollView>
  );
}
