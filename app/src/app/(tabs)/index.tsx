import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { ProjectCard } from '@/components/project/card';
import { CardGrid, Coach, MetaRow } from '@/components/project/common';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Card, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { speedLabel } from '@/lib/music';
import { addProject, addSection, useStore, hideTip } from '@/state/store';
import { listColumns } from '@/theme/layout';
import { S } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

export default function Home() {
  const { C } = useTheme();
  const { isExpanded, contentWidth } = useLayout({ hasNav: true });
  const cols = listColumns(contentWidth);
  const user = useStore((s) => s.user);
  const lastId = useStore((s) => s.lastSectionId);
  const sections = useStore((s) => s.sections);
  const projects = useStore((s) => s.projects);
  const draft = useStore((s) => s.draft);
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
  const draftFile = draft.audio ?? draft.audioHint;

  const startNew = () => {
    router.push('/new');
  };
  const compose = () => {
    const p = addProject('โน้ตใหม่', 'phin');
    const sec = addSection(p.id, { name: 'ท่อนที่ 1', composed: true, bars: 4 });
    router.push(`/section/${sec.id}?mode=edit`);
  };

  if (Object.keys(projects).length === 0 && !draftFile) {
    return (
      <Screen hasNav widthPreset="read">
        <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.xl }}>
          <Mascot size={96} mood="happy" />
          <T v="h2" center accessibilityRole="header">เริ่มเพลงแรกของคุณ</T>
          <T v="small" muted center>เลือกคลิปเสียงหรืออัดเสียง แล้วแอปจะถอดโน้ตให้ฝึกทีละท่อน</T>
          <Button big icon="music" label="ถอดลายใหม่" onPress={startNew} />
          <Button icon="pen" kind="ghost" label="เขียนโน้ตเอง" onPress={compose} />
        </View>
      </Screen>
    );
  }

  const greeting = (
    <Row gap={S.md}>
      <Mascot size={72} mood="happy" />
      <View style={{ flex: 1 }}>
        <T v="h2">สวัสดี{user ? ` ${user.name}` : ''} มาดีดพิณกัน</T>
        <T v="small" muted>ถอดลายจากเสียง ฝึกช้าทีละท่อน แล้วแก้โน้ตให้ตรงกับที่เราเล่น</T>
      </View>
    </Row>
  );

  const continueCard = last && lastProject ? (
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
          <T v="small" muted>
            {last.practice.loop.on
              ? `วนซ้ำห้อง ${last.practice.loop.a + 1}–${last.practice.loop.b}`
              : 'ไม่วนซ้ำ'}
          </T>
        </Row>
      </MetaRow>
      <Button big block icon="play" label={previous ? 'ฝึกต่อ' : 'เริ่มฝึก'} onPress={() => router.push(`/section/${last.id}?mode=practice`)} />
    </Card>
  ) : null;

  const shortcuts = (
    <Stack gap={S.sm}>
      <Button big block icon="music" label="ถอดลายใหม่" kind={last ? 'soft' : 'primary'} onPress={startNew} />
      {isExpanded || !last ? (
        <Button block icon="headphones" kind="soft" label="ลองฝึกจากตัวอย่าง" onPress={() => router.navigate('/explore')} />
      ) : null}
      <Button block icon="pen" kind="ghost" label="เขียนโน้ตเอง" onPress={compose} />
    </Stack>
  );

  return (
    <Screen hasNav widthPreset={cols > 1 ? 'list' : 'read'}>
      {isExpanded ? (
        continueCard ? (
          <View style={{ flexDirection: 'row', gap: S.lg, alignItems: 'flex-start' }}>
            <Stack gap={S.md} style={{ flex: 1.35, minWidth: 0 }}>
              {greeting}
              {continueCard}
            </Stack>
            <Stack gap={S.md} style={{ flex: 1, minWidth: 0 }}>
              {shortcuts}
            </Stack>
          </View>
        ) : (
          <Card style={{ gap: S.lg }}>
            {greeting}
            <Row gap={S.sm} wrap>
              <View style={{ flex: 1.2, minWidth: 200 }}>
                <Button big block icon="music" label="ถอดลายใหม่" kind="primary" onPress={startNew} />
              </View>
              <View style={{ flex: 1, minWidth: 180 }}>
                <Button big block icon="headphones" kind="soft" label="ลองฝึกจากตัวอย่าง" onPress={() => router.navigate('/explore')} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <Button big block icon="pen" kind="ghost" label="เขียนโน้ตเอง" onPress={compose} />
              </View>
            </Row>
          </Card>
        )
      ) : (
        <>
          {greeting}
          {continueCard}
          {shortcuts}
        </>
      )}

      {draftFile ? (
        <Card style={{ borderColor: C.lineStrong }}>
          <Row gap={S.md} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Row gap={S.sm} style={{ flex: 1, minWidth: 180 }}>
              <Icon name="file" size={20} color={C.primaryInk} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T v="smallBold">มีร่างที่ยังไม่ได้ถอด</T>
                <T v="small" muted numberOfLines={1}>{draftFile.name}</T>
              </View>
            </Row>
            <Button kind="soft" label="ทำร่างต่อ" iconRight="right" onPress={() => router.push('/new')} />
          </Row>
        </Card>
      ) : null}

      {tips && !coachOff ? (
        <Coach onDismiss={() => hideTip('home')}>
          <T v="smallBold">เริ่มครั้งแรก? </T>ใช้คลิปพิณเดี่ยวที่ไม่มีเสียงพูดทับ ถอดทั้งเพลงหรือเลือกเฉพาะช่วงก็ได้ ช่วงสั้นถอดเสร็จเร็วกว่า
        </Coach>
      ) : null}

      <Stack gap={S.sm}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T v="h3">โปรเจกต์ล่าสุด</T>
          <Button kind="ghost" label="ดูทั้งหมด" iconRight="right" style={{ borderWidth: 0 }} onPress={() => router.navigate('/projects')} />
        </Row>
        {recent.length === 0 ? (
          <T v="small" muted>ยังไม่มีโปรเจกต์ เริ่มจากถอดลายใหม่ได้เลย</T>
        ) : (
          <CardGrid
            items={recent.slice(0, cols > 1 ? 6 : 3)}
            cols={cols}
            keyExtractor={(p) => p.id}
            renderItem={(p) => <ProjectCard project={p} now={now} variant={cols > 1 ? 'tile' : 'row'} />}
          />
        )}
      </Stack>
    </Screen>
  );
}
