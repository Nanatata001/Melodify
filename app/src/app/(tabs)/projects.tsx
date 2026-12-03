import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';

import { ProjectCard } from '@/components/project/card';
import { RestoreProjectsControl } from '@/components/project/cloud-backup-controls';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { addProject, useStore } from '@/state/store';
import { C, F, R, S, TOUCH } from '@/theme/tokens';

export default function Projects() {
  const projects = useStore((s) => s.projects);
  const [q, setQ] = useState('');
  const [now] = useState(() => Date.now());

  const all = useMemo(() => Object.values(projects).sort((a, b) => b.updatedAt - a.updatedAt), [projects]);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? all.filter((p) => p.name.toLowerCase().includes(k)) : all;
  }, [all, q]);

  const create = () => {
    const p = addProject('โปรเจกต์ใหม่', 'phin');
    router.push(`/project/${p.id}`);
  };

  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="h1">โปรเจกต์ของฉัน</T>
      </Row>
      <Button block icon="plus" label="โปรเจกต์ใหม่" onPress={create} />
      <RestoreProjectsControl />

      <Row gap={S.sm} style={{ minHeight: TOUCH, borderRadius: R.pill, borderWidth: 1.5, borderColor: C.lineInput, backgroundColor: C.surface, paddingHorizontal: S.lg }}>
        <Icon name="search" size={18} color={C.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="ค้นหาโปรเจกต์ของฉัน"
          placeholderTextColor={C.muted}
          accessibilityLabel="ค้นหาโปรเจกต์ของฉัน"
          returnKeyType="search"
          style={{ flex: 1, minHeight: TOUCH, fontFamily: F.regular, fontSize: 16, color: C.ink }}
        />
      </Row>
      <T v="small" muted accessibilityLiveRegion="polite">{shown.length} โปรเจกต์</T>

      {shown.length === 0 ? (
        <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.xl }}>
          <Mascot size={96} mood="oops" />
          <T v="bodyBold" center>{all.length === 0 ? 'ยังไม่มีโปรเจกต์' : 'ไม่พบโปรเจกต์ที่ค้นหา'}</T>
          <T v="small" muted center>{all.length === 0 ? 'สร้างโปรเจกต์แรก แล้วเพิ่มท่อนที่อยากฝึก' : 'ลองใช้คำอื่น'}</T>
        </View>
      ) : (
        <Stack gap={S.sm}>
          {shown.map((p) => <ProjectCard key={p.id} project={p} now={now} />)}
        </Stack>
      )}
    </Screen>
  );
}
