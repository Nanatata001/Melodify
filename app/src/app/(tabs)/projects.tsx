import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';

import { ProjectCard } from '@/components/project/card';
import { RestoreProjectsControl } from '@/components/project/cloud-backup-controls';
import { CardGrid } from '@/components/project/common';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Chip, Row, Screen } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { addProject, useStore } from '@/state/store';
import { listColumns } from '@/theme/layout';
import { F, R, S, TOUCH } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

type FilterKey = 'all' | 'phin' | 'guitar' | 'shared';
type SortKey = 'recent' | 'name';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'phin', label: 'พิณ' },
  { key: 'guitar', label: 'กีตาร์' },
  { key: 'shared', label: 'แชร์แล้ว' },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'recent', label: 'ล่าสุด' },
  { key: 'name', label: 'ชื่อ ก–ฮ' },
];

export default function Projects() {
  const { C } = useTheme();
  const { isCompact, contentWidth } = useLayout({ hasNav: true });
  const cols = listColumns(contentWidth);
  const projects = useStore((s) => s.projects);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [now] = useState(() => Date.now());

  const all = useMemo(() => Object.values(projects), [projects]);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    const list = all.filter((p) => {
      if (k && !p.name.toLowerCase().includes(k)) return false;
      if (filter === 'phin' && p.instrument !== 'phin') return false;
      if (filter === 'guitar' && p.instrument !== 'guitar') return false;
      if (filter === 'shared' && p.share.vis === 'private') return false;
      return true;
    });
    return [...list].sort((a, b) =>
      sort === 'name' ? a.name.localeCompare(b.name, 'th') : b.updatedAt - a.updatedAt,
    );
  }, [all, q, filter, sort]);

  const create = () => {
    const p = addProject('โปรเจกต์ใหม่', 'phin');
    router.push(`/project/${p.id}`);
  };

  const hasFilters = q.trim() !== '' || filter !== 'all';

  if (all.length === 0) {
    return (
      <Screen hasNav widthPreset="read">
        {/* keep the page title so the tab reads the same with or without projects */}
        <T v="h1" accessibilityRole="header">โปรเจกต์ของฉัน</T>
        <RestoreProjectsControl />
        <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.xl }}>
          <Mascot size={96} mood="happy" />
          <T v="h2" center>ยังไม่มีโปรเจกต์</T>
          <T v="small" muted center>เริ่มจากถอดลายเพลงแรก แล้วโปรเจกต์จะมาอยู่ที่นี่</T>
          <Button big icon="music" label="ถอดลายใหม่" onPress={() => router.push('/new')} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen hasNav widthPreset={cols > 1 ? 'list' : 'read'}>
      {isCompact ? (
        <>
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="h1" accessibilityRole="header">โปรเจกต์ของฉัน</T>
          </Row>
          <Button block icon="plus" label="โปรเจกต์ใหม่" onPress={create} />
        </>
      ) : (
        <Row style={{ justifyContent: 'space-between' }}>
          <T v="h1" accessibilityRole="header">โปรเจกต์ของฉัน</T>
          <Button icon="plus" label="โปรเจกต์ใหม่" onPress={create} />
        </Row>
      )}
      <RestoreProjectsControl />

      <Row gap={S.sm} style={{ minHeight: TOUCH, borderRadius: R.pill, borderWidth: 1, borderColor: C.lineInput, backgroundColor: C.surface, paddingLeft: S.lg, paddingRight: S.xs }}>
        <Icon name="search" size={18} color={C.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="ค้นหาโปรเจกต์ของฉัน"
          placeholderTextColor={C.muted}
          accessibilityLabel="ค้นหาโปรเจกต์ของฉัน"
          returnKeyType="search"
          style={{ flex: 1, minHeight: TOUCH, fontFamily: F.regular, fontSize: 16, color: C.ink, backgroundColor: C.surface }}
        />
        {q.length > 0 ? (
          <IconButton icon="x" label="ล้างคำค้นหา" size={TOUCH} onPress={() => setQ('')} />
        ) : null}
      </Row>

      <Row wrap gap={S.xs} style={{ justifyContent: 'space-between' }}>
        <Row wrap gap={S.xs}>
          {FILTERS.map((f) => (
            <Chip key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />
          ))}
        </Row>
        <Row wrap gap={S.xs}>
          {SORTS.map((s) => (
            <Chip key={s.key} label={s.label} selected={sort === s.key} onPress={() => setSort(s.key)} />
          ))}
        </Row>
      </Row>

      <T v="small" muted accessibilityLiveRegion="polite">{shown.length} โปรเจกต์</T>

      {shown.length === 0 ? (
        <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.xl }}>
          <Mascot size={96} mood="oops" />
          <T v="bodyBold" center>{all.length === 0 ? 'ยังไม่มีโปรเจกต์' : 'ไม่พบโปรเจกต์ที่ค้นหา'}</T>
          <T v="small" muted center>{all.length === 0 ? 'สร้างโปรเจกต์แรก แล้วเพิ่มท่อนที่อยากฝึก' : 'ลองใช้คำอื่นหรือล้างตัวกรอง'}</T>
          {hasFilters ? (
            <Button kind="soft" label="ล้างตัวกรอง" onPress={() => { setQ(''); setFilter('all'); }} />
          ) : null}
        </View>
      ) : (
        <CardGrid
          items={shown}
          cols={cols}
          keyExtractor={(p) => p.id}
          renderItem={(p) => <ProjectCard project={p} now={now} variant={cols > 1 ? 'tile' : 'row'} />}
        />
      )}
    </Screen>
  );
}
