import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { ProjectCard } from '@/components/project/card';
import { Coach, MetaRow } from '@/components/project/common';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Card, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { speedLabel } from '@/lib/music';
import { addProject, addSection, useStore, hideTip } from '@/state/store';
import { C, S } from '@/theme/tokens';

export default function Home() {
  const user = useStore((s) => s.user);
  const lastId = useStore((s) => s.lastSectionId);
  const sections = useStore((s) => s.sections);
  const projects = useStore((s) => s.projects);
  const tips = useStore((s) => s.tips);
  const coachOff = useStore((s) => !!s.hiddenTips['home']);
  const [now] = useState(() => Date.now());

  const recent = useMemo(
    () => Object.values(projects)
      .filter((project) => !project.sectionIds.some((id) => sections[id]?.demo))
      .sort((a, b) => b.updatedAt - a.updatedAt),
    [projects, sections],
  );
  const ready = (id: string) => {
    const section = sections[id];
    return section && !section.demo && section.notes.length && projects[section.projectId] ? section : undefined;
  };
  const previous = lastId ? ready(lastId) : undefined;
  const last = previous ?? recent.flatMap((project) => project.sectionIds).map(ready).find(Boolean);
  const lastProject = last ? projects[last.projectId] : undefined;

  const startNew = () => {
    router.push('/new');
  };
  const compose = () => {
    const p = addProject('โน้ตใหม่', 'phin');
    const sec = addSection(p.id, { name: 'ท่อนที่ 1', composed: true, bars: 4 });
    router.push(`/section/${sec.id}?mode=edit`);
  };

  return (
    <Screen>
      <Row gap={S.md}>
        <Mascot size={72} mood="happy" />
        <View style={{ flex: 1 }}>
          <T v="h2">สวัสดี{user ? ` ${user.name}` : ''} มาดีดพิณกัน</T>
          <T v="small" muted>ถอดลายจากเสียง ฝึกช้าทีละท่อน แล้วแก้โน้ตให้ตรงกับที่เราเล่น</T>
        </View>
      </Row>

      {tips && !coachOff ? (
        <Coach onDismiss={() => hideTip('home')}>
          <T v="smallBold">เริ่มครั้งแรก? </T>ใช้คลิปพิณเดี่ยวที่ไม่มีเสียงพูดทับ ถอดทั้งเพลงหรือเลือกเฉพาะช่วงก็ได้ ช่วงสั้นถอดเสร็จเร็วกว่า
        </Coach>
      ) : null}

      {last && lastProject ? (
        <Card style={{ borderColor: C.primary, borderWidth: 1.5 }}>
          <T v="label" color={C.primaryInk}>{previous ? 'ฝึกต่อจากครั้งก่อน' : 'ท่อนพร้อมฝึก'}</T>
          <View>
            <T v="h2" numberOfLines={1}>{last.name}</T>
            <T v="small" muted numberOfLines={1}>{lastProject.name}</T>
          </View>
          <MetaRow>
            <Row gap={6}><Icon name="gauge" size={16} color={C.muted} /><T v="small" muted>{speedLabel(last.practice.speed)}</T></Row>
            <Row gap={6}>
              <Icon name="repeat" size={16} color={C.muted} />
              <T v="small" muted>{last.practice.loop.on ? 'วนซ้ำอยู่' : 'ไม่วนซ้ำ'}</T>
            </Row>
          </MetaRow>
          <Button big block icon="play" label={previous ? 'ฝึกต่อ' : 'เริ่มฝึก'} onPress={() => router.push(`/section/${last.id}?mode=practice`)} />
        </Card>
      ) : null}

      <Stack gap={S.sm}>
        <Button big block icon="music" label="ถอดลายใหม่" kind={last ? 'soft' : 'primary'} onPress={startNew} />
        {!last ? <Button block icon="headphones" kind="soft" label="ลองฝึกจากตัวอย่าง" onPress={() => router.navigate('/explore')} /> : null}
        <Button block icon="pen" kind="ghost" label="เขียนโน้ตเอง" onPress={compose} />
      </Stack>

      <Stack gap={S.sm}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T v="h3">โปรเจกต์ล่าสุด</T>
          <Button kind="ghost" label="ดูทั้งหมด" iconRight="right" style={{ borderWidth: 0 }} onPress={() => router.navigate('/projects')} />
        </Row>
        {recent.length === 0 ? (
          <T v="small" muted>ยังไม่มีโปรเจกต์ เริ่มจากถอดลายใหม่ได้เลย</T>
        ) : (
          recent.slice(0, 3).map((p) => <ProjectCard key={p.id} project={p} now={now} />)
        )}
      </Stack>
    </Screen>
  );
}
