import { router } from 'expo-router';
import { useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Badge, Card, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { S } from '@/theme/tokens';
import type { Project } from '@/state/store';
import { Cover, relTime } from './common';

export function ProjectCard({
  project,
  now,
  variant = 'row',
  metaSummary,
  style,
}: {
  project: Project;
  now: number;
  variant?: 'row' | 'tile';
  metaSummary?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const [coverW, setCoverW] = useState(0);
  const instrumentLabel = project.instrument === 'phin' ? 'พิณ' : 'กีตาร์';
  const shareLabel = project.share.vis === 'public' ? 'สาธารณะ' : project.share.vis === 'link' ? 'มีลิงก์' : 'ส่วนตัว';
  const shareTone = project.share.vis === 'private' ? 'info' : 'ok';
  const metaText = metaSummary ?? `${project.sectionIds.length} ท่อน · ${relTime(project.updatedAt, now)}`;
  const initial = project.name.trim().charAt(0);

  if (variant === 'tile') {
    return (
      <Card
        onPress={() => router.push(`/project/${project.id}`)}
        label={`เปิดโปรเจกต์ ${project.name}`}
        style={[{ flex: 1 }, style]}>
        <View
          style={{ width: '100%', height: 88, borderRadius: 14, overflow: 'hidden' }}
          onLayout={(e) => setCoverW(Math.round(e.nativeEvent.layout.width))}>
          <Cover colors={project.cover} width={coverW || 320} height={88} initial={initial} />
        </View>
        <Stack gap={S.xs} style={{ flex: 1, justifyContent: 'space-between' }}>
          <Stack gap={S.xs}>
            <T v="bodyBold" numberOfLines={2}>{project.name}</T>
            <T v="small" muted numberOfLines={1}>{metaText}</T>
          </Stack>
          <Row gap={S.xs} wrap>
            <Badge label={instrumentLabel} tone="info" />
            <Badge label={shareLabel} tone={shareTone} />
          </Row>
        </Stack>
      </Card>
    );
  }

  return (
    <Card onPress={() => router.push(`/project/${project.id}`)} label={`เปิดโปรเจกต์ ${project.name}`} style={style}>
      <Row gap={S.md}>
        <Cover colors={project.cover} initial={initial} />
        <Row gap={S.xs} style={{ flex: 1, minWidth: 0, flexDirection: 'column', alignItems: 'flex-start' }}>
          <T v="bodyBold" numberOfLines={1}>{project.name}</T>
          <T v="small" muted numberOfLines={1}>{metaText}</T>
        </Row>
        <Row gap={S.xs} wrap style={{ justifyContent: 'flex-end' }}>
          <Badge label={instrumentLabel} tone="info" />
          <Badge label={shareLabel} tone={shareTone} />
        </Row>
      </Row>
    </Card>
  );
}
