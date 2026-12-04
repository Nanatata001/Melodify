import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, TextInput, View } from 'react-native';

import { CardGrid } from '@/components/project/common';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Badge, Card, Chip, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { hasToken, listCommunityProjects, setCommunityLike, type CommunitySummary } from '@/lib/api';
import { samples } from '@/state/mock';
import { useStore } from '@/state/store';
import { listColumns } from '@/theme/layout';
import { F, R, S, TOUCH } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

type InstrumentFilter = 'all' | 'phin' | 'guitar';
type SortKey = 'recent' | 'liked';

const INSTRUMENTS: { key: InstrumentFilter; label: string }[] = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'phin', label: 'พิณ' },
  { key: 'guitar', label: 'กีตาร์' },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'recent', label: 'ล่าสุด' },
  { key: 'liked', label: 'ยอดนิยม' },
];

export default function Explore() {
  const { C } = useTheme();
  const { contentWidth } = useLayout({ hasNav: true });
  const cols = listColumns(contentWidth);
  const serverBase = useStore((s) => s.serverBase);
  const user = useStore((s) => s.user);
  const [rows, setRows] = useState<CommunitySummary[]>([]);
  const [query, setQuery] = useState('');
  const [instrument, setInstrument] = useState<InstrumentFilter>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (term: string, inst: InstrumentFilter = instrument, sortBy: SortKey = sort) => {
    setLoading(true);
    setError(null);
    try {
      setRows(await listCommunityProjects({
        q: term.trim(),
        instrument: inst === 'all' ? undefined : inst,
        sort: sortBy,
      }));
    } catch (e) { setError(e instanceof Error ? e.message : 'โหลดคลังชุมชนไม่สำเร็จ'); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    let active = true;
    listCommunityProjects({
      q: '',
      instrument: instrument === 'all' ? undefined : instrument,
      sort,
    }).then((items) => {
      if (active) setRows(items);
    }).catch((e: unknown) => {
      if (active) setError(e instanceof Error ? e.message : 'โหลดคลังชุมชนไม่สำเร็จ');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [serverBase, instrument, sort]);

  const like = async (project: CommunitySummary) => {
    if (!serverBase || !user || !hasToken()) {
      setError('เข้าสู่ระบบและเชื่อมต่อเซิร์ฟเวอร์เพื่อกดใจ');
      return;
    }
    try {
      const result = await setCommunityLike(project.id, !project.liked);
      setRows((current) => current.map((item) => item.id === project.id ? { ...item, ...result } : item));
    } catch (e) { setError(e instanceof Error ? e.message : 'กดใจไม่สำเร็จ'); }
  };

  return (
    <Screen hasNav widthPreset={cols > 1 ? 'list' : 'read'}>
      <Stack gap={S.sm}>
        <T v="h1" accessibilityRole="header">คลังชุมชน</T>
        <T v="small" muted>ค้นหาลายพิณจากผู้ใช้ ดูโน้ตและแท็บ แล้วฝึกต่อได้</T>
      </Stack>

      <Row gap={S.sm}>
        <Row gap={S.sm} style={{ flex: 1, minHeight: TOUCH, borderWidth: 1, borderColor: C.lineInput, borderRadius: R.pill, backgroundColor: C.surface, paddingLeft: S.lg, paddingRight: S.xs }}>
          <Icon name="search" size={18} color={C.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            onSubmitEditing={() => void search(query)}
            placeholder="ค้นหาชื่อเพลงหรือผู้สร้าง"
            placeholderTextColor={C.muted}
            accessibilityLabel="ค้นหาในคลังชุมชน"
            style={{ flex: 1, minHeight: TOUCH, fontFamily: F.regular, fontSize: 16, color: C.ink, backgroundColor: C.surface }}
          />
          {query.length > 0 ? (
            <IconButton
              icon="x"
              label="ล้างคำค้นหา"
              size={TOUCH}
              onPress={() => { setQuery(''); void search(''); }}
            />
          ) : null}
        </Row>
        <Button label="ค้นหา" icon="compass" onPress={() => void search(query)} />
      </Row>

      <Row wrap gap={S.xs} style={{ justifyContent: 'space-between' }}>
        <Row wrap gap={S.xs}>
          {INSTRUMENTS.map((f) => (
            <Chip key={f.key} label={f.label} selected={instrument === f.key} onPress={() => setInstrument(f.key)} />
          ))}
        </Row>
        <Row wrap gap={S.xs}>
          {SORTS.map((s) => (
            <Chip key={s.key} label={s.label} selected={sort === s.key} onPress={() => setSort(s.key)} />
          ))}
        </Row>
      </Row>

      {error ? <Notice tone="warn">{error}</Notice> : null}
      {loading ? <ActivityIndicator color={C.primary} /> : null}
      {!loading && !error && rows.length === 0 ? <Notice>ยังไม่มีผลงานสาธารณะตรงกับคำค้น ลองค้นคำอื่นหรือกลับมาดูภายหลัง</Notice> : null}

      <CardGrid
        items={rows}
        cols={cols}
        keyExtractor={(project) => project.id}
        renderItem={(project) => (
          <Card style={{ flex: 1, justifyContent: 'space-between' }}>
            <View style={{ gap: S.xs }}>
              <T v="h3" accessibilityRole="header" numberOfLines={2}>{project.title}</T>
              <Row wrap>
                <T v="small">โดย {project.author_name}</T>
                <Badge label={`แรงก์ ${project.author_rank.name}`} />
                <Badge label={project.status === 'creator_edited' ? 'ผู้สร้างแก้แล้ว' : 'AI ถอดแล้ว'} />
                {project.pending_suggestions ? <Badge label={`${project.pending_suggestions} รอตรวจ`} tone="warn" /> : null}
              </Row>
              <T v="label" muted>{project.section_count} ท่อน · {project.instrument === 'phin' ? 'พิณ' : 'กีตาร์'} · แรงก์คือระดับการมีส่วนร่วม ไม่ใช่การรับรองโน้ต</T>
            </View>
            <Row wrap>
              <Button label="ดูโน้ตและฝึก" icon="play" onPress={() => router.push({ pathname: '/community/[id]', params: { id: project.id } })} />
              <Button label={`${project.liked ? 'กดใจแล้ว' : 'กดใจ'} · ${project.likes}`} icon="heart" kind={project.liked ? 'primary' : 'soft'} onPress={() => void like(project)} />
            </Row>
          </Card>
        )}
      />

      <Stack gap={S.sm}>
        <T v="h3" accessibilityRole="header">ลองฝึกจากตัวอย่าง</T>
        <T v="small" muted>ตัวอย่างเหล่านี้ไม่ใช่ผลงานจากคลังสาธารณะ</T>
        <CardGrid
          items={Object.values(samples.projects)}
          cols={cols}
          keyExtractor={(project) => project.id}
          renderItem={(project) => {
            const sections = project.sectionIds.map((id) => samples.sections[id]).filter((section) => section.state !== 'none');
            return (
              <Card style={{ flex: 1 }}>
                <T v="h3">{project.name}</T>
                {sections.map((section) => (
                  <Button key={section.id} label={`ฝึก${section.name}`} icon="play" kind="soft" onPress={() =>
                    router.push({ pathname: '/section/[id]', params: { id: section.id, mode: 'practice', sample: '1' } })
                  } />
                ))}
              </Card>
            );
          }}
        />
      </Stack>
    </Screen>
  );
}
