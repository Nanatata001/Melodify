import { router } from 'expo-router';

import { Badge, Card, Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { S } from '@/theme/tokens';
import type { Project } from '@/state/store';
import { Cover, relTime } from './common';

export function ProjectCard({ project, now }: { project: Project; now: number }) {
  return (
    <Card onPress={() => router.push(`/project/${project.id}`)} label={`เปิดโปรเจกต์ ${project.name}`}>
      <Row gap={S.md}>
        <Cover colors={project.cover} />
        <Row gap={S.xs} style={{ flex: 1, minWidth: 0, flexDirection: 'column', alignItems: 'flex-start' }}>
          <T v="bodyBold" numberOfLines={1}>{project.name}</T>
          <T v="small" muted>{project.sectionIds.length} ท่อน · {relTime(project.updatedAt, now)}</T>
        </Row>
        <Badge
          label={project.share.vis === 'public' ? 'สาธารณะ' : project.share.vis === 'link' ? 'มีลิงก์' : 'ส่วนตัว'}
          tone={project.share.vis === 'private' ? 'info' : 'ok'} />
      </Row>
    </Card>
  );
}
