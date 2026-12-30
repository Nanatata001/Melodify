import { memo, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { onWidth } from '@/hooks/use-layout';
import { keyFifths } from '@/lib/v13/export-musicxml';
import { useI18n } from '@/lib/v13/i18n';
import { resolveTuning } from '@/lib/v13/score-bridge';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioProject } from '@/types/v13';

import { ScoreButton, scoreStyles } from './score-controls';
import { buildTextTab, pitchName, scoreKeys, thaiPitch, type ScoreEntry, type scoreSections } from './score-model';
import { ScoreStaff } from './score-staff';
import { slotOf } from './staff-layout';
import { scoreStrings } from './strings';

export const scorePaperId = 'v13-score-paper';

type ScoreSections = ReturnType<typeof scoreSections>;

export function ScoreSection({ id, number, label, paper, children }: {
  id: ScoreSections[number];
  number: number;
  label: string;
  paper: boolean;
  children: ReactNode;
}) {
  return (
    <View nativeID={`score-section-${id}`} style={{ gap: 10, minWidth: 0 }}>
      <Text accessibilityRole="header" style={[styles.section, paper && styles.paperSection]}>
        {`${number}. ${label.replace(/^\d+\.\s*/, '')}`}
      </Text>
      {children}
    </View>
  );
}

function itemLabel({ item }: ScoreEntry, doMidi: number) {
  if (item.type === 'chord') return item.chord;
  if (item.type === 'rest') return '–';
  return `${thaiPitch(item.midi, doMidi)} (${pitchName(item.midi)})`;
}

export const ScorePaper = memo(function ScorePaper({
  project, entries, doMidi, paper, zoom, sections, compact, startWidth = 0, activeId, activeBar, selectedId, loopBars, onMetadataChange,
  noteBeats, onAdd, onFirstNote, onSelect, onRemove, onHoverPitch, onPressBar, children,
}: {
  project: StudioProject;
  entries: ScoreEntry[];
  /** the sheet's ด */
  doMidi: number;
  paper: boolean;
  zoom: number;
  sections: ScoreSections;
  compact: boolean;
  /** the page's width, to lay the staff out before the first measurement */
  startWidth?: number;
  activeId?: string;
  activeBar?: number;
  selectedId: string | null;
  loopBars?: [number, number] | null;
  onMetadataChange: (field: 'title' | 'composer' | 'lyrics', value: string) => void;
  noteBeats?: number;
  /** edit mode only: a click on the staff places a note there; without a slot it goes to the end */
  onAdd?: (midi: number, slot?: number) => void;
  onFirstNote: () => void;
  onSelect: (entry: ScoreEntry) => void;
  onRemove: (id: string) => void;
  onHoverPitch?: (midi: number | null) => void;
  /** practice: tap a bar number to loop it */
  onPressBar?: (bar: number) => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [width, setWidth] = useState(Math.max(0, startWidth - 38)); // less the card's padding and border
  const [metaOpen, setMetaOpen] = useState(false);
  const [stampsOpen, setStampsOpen] = useState(false);
  const staffNumber = sections.indexOf('staff') + 1;
  const thaiBarsNumber = sections.indexOf('thai-bars') + 1;
  const stampsNumber = sections.indexOf('stamps') + 1;
  const textTabNumber = sections.indexOf('text-tab') + 1;
  const textTab = useMemo(() => {
    if (!textTabNumber) return [];
    const { open } = resolveTuning(project.instrument, project.tuning, project.capo);
    return buildTextTab(entries, Object.values(open), project.bpm, !paper);
  }, [entries, textTabNumber, paper, project.bpm, project.instrument, project.tuning, project.capo]);
  const metaFields = [['title', 'scoreTitlePlaceholder'], ['composer', 'scoreComposerPlaceholder']] as const;
  const keyLabel = scoreKeys.find(([id]) => id === project.musicalKey)?.[1] ?? 'keyPhinOpt';
  const beatNotes = (beat: number) => entries.filter(({ note, startMs }) => note && Math.floor(slotOf(startMs, project.bpm) / 4) === beat);
  const inputColors = paper ? styles.paperInput : null;
  const insetColors = paper ? styles.paperInset : null;
  const ink = paper ? styles.paperInk : null;
  const renderStamp = (entry: ScoreEntry, i: number) => {
    const { item } = entry;
    const chord = item.type === 'chord';
    const active = !paper && (item.id === activeId || item.id === selectedId);
    const label = itemLabel(entry, doMidi);
    const labelStyle = [scoreStyles.title, ink, chord && { color: paper ? '#4c3810' : T.accent }];
    return (
      <View key={item.id} style={[scoreStyles.inset, insetColors, styles.stamp,
        chord && (paper ? styles.paperChord : styles.chord), active && { borderColor: T.accent }]}>
        {paper ? <Text style={[labelStyle, { paddingHorizontal: 10 }]}>{label}</Text> : (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel={item.type === 'rest' ? t('scoreAddRest') : `${i + 1}. ${label}`}
              onPress={() => onSelect(entry)} style={styles.stampAction}>
              <Text style={labelStyle}>{label}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`${t('btnDelete')} ${label}`}
              onPress={() => onRemove(item.id)} style={[styles.stampAction, { minWidth: 44, paddingHorizontal: 0 }]}>
              <Text style={scoreStyles.muted}>×</Text>
            </Pressable>
          </>
        )}
      </View>
    );
  };

  return (
    <View nativeID={scorePaperId} style={[scoreStyles.card, styles.paperShell, paper && styles.paper,
      paper && (compact ? styles.compactPaper : styles.widePaper)]}>
      <View onLayout={onWidth(setWidth)} style={{ gap: 16, minWidth: 0 }}>
        {paper && (
          <View style={[scoreStyles.row, styles.banner]}>
            <Text style={[scoreStyles.muted, ink]}>{t('scorePaperMeta')}</Text>
            <Text style={[scoreStyles.mono, ink]}>{t(keyLabel)} · {project.bpm || '—'} BPM</Text>
          </View>
        )}
        {compact && !paper && !metaOpen ? (
          <Pressable nativeID="score-meta" accessibilityRole="button" accessibilityLabel={t('scoreEditTitle')}
            onPress={() => setMetaOpen(true)} style={[scoreStyles.inset, styles.input, { minHeight: 44, justifyContent: 'center' }]}>
            <Text numberOfLines={1} style={[scoreStyles.title, !project.title && { color: T.text3 }]}>
              {[project.title || t('scoreTitlePlaceholder'), project.composer].filter(Boolean).join(' · ')}
            </Text>
          </Pressable>
        ) : (
        <View nativeID="score-meta" style={{ flexDirection: compact ? 'column' : 'row', gap: 10 }}>
          {metaFields.map(([field, label]) => (
            <TextInput key={field} value={project[field]} accessibilityLabel={t(label)}
              placeholder={t(label)} placeholderTextColor={paper ? '#6b7280' : T.text3}
              onChangeText={(text) => onMetadataChange(field, text)}
              style={[scoreStyles.inset, styles.input, inputColors, !compact && { flex: field === 'title' ? 1.4 : 1 },
                field === 'title' && { fontSize: 18, fontFamily: F.bold }]} />
          ))}
        </View>
        )}
        {staffNumber > 0 && (
          <ScoreSection id="staff" number={staffNumber} label={t(onAdd ? 'secStaff' : 'scoreStaff')} paper={paper}>
            <ScoreStaff entries={entries} doMidi={doMidi} flats={keyFifths[project.musicalKey] < 0} bpm={project.bpm} paper={paper} width={width} zoom={zoom}
              activeId={activeId} activeBar={activeBar} selectedId={selectedId} loopBars={loopBars}
              noteBeats={noteBeats} onAdd={onAdd} onHoverPitch={onHoverPitch} onPressBar={onPressBar} onSelect={onSelect} />
          </ScoreSection>
        )}
        {thaiBarsNumber > 0 && (
          <ScoreSection id="thai-bars" number={thaiBarsNumber} label={t('secThai')} paper={paper}>
            <View nativeID="score-thai-bars" style={{ flexDirection: compact ? 'column' : 'row', gap: 8 }}>
              {Array.from({ length: 4 }, (_, bar) => (
                <View key={bar} style={[scoreStyles.inset, insetColors, styles.bar, !compact && { flex: 1 }]}>
                  <Text style={[styles.barLabel, ink]}>BAR {bar + 1}</Text>
                  <View style={{ flexDirection: 'row', gap: 4 }}>
                    {Array.from({ length: 4 }, (_, cell) => {
                      const notes = beatNotes(bar * 4 + cell);
                      const content = notes.map(({ item }) => (item.type === 'note' ? thaiPitch(item.midi, doMidi) : '')).join(' ') || '–';
                      const active = !paper && notes.some(({ item }) => item.id === activeId);
                      const cellStyle = [styles.cell, paper && styles.paperCell, active && styles.active];
                      const cellText = <Text style={[scoreStyles.title, ink, !notes.length && { opacity: 0.45 }, active && { color: T.accentInk }]}>{content}</Text>;
                      return notes.length && !paper ? (
                        <Pressable key={cell} accessibilityRole="button" accessibilityLabel={`BAR ${bar + 1} · ${notes.map((entry) => itemLabel(entry, doMidi)).join(' ')}`}
                          onPress={() => onSelect(notes[0])} style={cellStyle}>{cellText}</Pressable>
                      ) : <View key={cell} style={cellStyle}>{cellText}</View>;
                    })}
                  </View>
                </View>
              ))}
            </View>
          </ScoreSection>
        )}
        {stampsNumber > 0 && (
          <ScoreSection id="stamps" number={stampsNumber} label={t('secStamps')} paper={paper}>
            {!paper && entries.length > 32 && !stampsOpen ? (
              <ScoreButton label={t('scoreShowNotes', { count: entries.length })} onPress={() => setStampsOpen(true)} />
            ) : entries.length ? (
              !paper && entries.length > 40 ? (
                <FlatList horizontal data={entries} keyExtractor={({ item }) => item.id}
                  contentContainerStyle={styles.stampList} keyboardShouldPersistTaps="handled"
                  renderItem={({ item, index }) => renderStamp(item, index)} />
              ) : paper ? (
                <View style={[scoreStyles.row, styles.stampList]}>{entries.map(renderStamp)}</View>
              ) : (
                <ScrollView style={{ maxHeight: 196 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                  <View style={[scoreStyles.row, styles.stampList]}>{entries.map(renderStamp)}</View>
                </ScrollView>
              )
            ) : !paper ? (
              <View style={scoreStyles.row}>
                <Text style={[scoreStyles.muted, { flexShrink: 1 }]}>{t('scoreNoItems')}</Text>
                <ScoreButton label={t('addFirstNote')} tone="goldSoft" onPress={onFirstNote} />
              </View>
            ) : <Text style={[scoreStyles.muted, ink]}>–</Text>}
          </ScoreSection>
        )}
        {textTabNumber > 0 && (
          <ScoreSection id="text-tab" number={textTabNumber} label={project.instrument === 'guitar' ? t(scoreStrings.guitarTab) : t('secTab')} paper={paper}>
            {paper ? (
              <View style={[scoreStyles.inset, insetColors, styles.tab]}>{textTab.map((block, i) => (
                <Text key={i} style={[scoreStyles.mono, ink, styles.tabText, { fontSize: compact ? 9 : 12 }]}>{block}</Text>
              ))}</View>
            ) : (
              <ScrollView horizontal style={[scoreStyles.inset, styles.tab]} keyboardShouldPersistTaps="handled">
                <View style={{ gap: 10 }}>
                  {textTab.map((block, i) => <Text key={i} style={[scoreStyles.mono, styles.tabText]}>{block}</Text>)}
                </View>
              </ScrollView>
            )}
          </ScoreSection>
        )}
        {children}
        <ScoreSection id="lyrics" number={sections.indexOf('lyrics') + 1} label={t('secLyrics')} paper={paper}>
          <TextInput value={project.lyrics} onChangeText={(text) => onMetadataChange('lyrics', text)}
            accessibilityLabel={t('scoreLyricsPlaceholder')} placeholder={t('scoreLyricsPlaceholder')}
            placeholderTextColor={paper ? '#6b7280' : T.text3} multiline
            style={[scoreStyles.inset, styles.input, styles.lyrics, inputColors]} />
        </ScoreSection>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  paperShell: { padding: 18 },
  paper: { width: '100%', maxWidth: 880, alignSelf: 'center', backgroundColor: '#faf9f5', borderColor: '#d7d2c6' },
  compactPaper: { paddingHorizontal: 14 },
  widePaper: { paddingHorizontal: 40, paddingVertical: 36 },
  banner: { justifyContent: 'space-between', borderBottomWidth: 1.5, borderColor: '#2b2f3a', paddingBottom: 10 },
  section: { ...scoreStyles.muted, fontFamily: F.semibold, borderBottomWidth: 1, borderColor: T.border, paddingBottom: 6 },
  paperSection: { color: '#4b5263', borderColor: '#dfd9cc' },
  input: { minHeight: 48, minWidth: 0, color: T.text, fontSize: 14, fontFamily: F.regular, paddingHorizontal: 11, paddingVertical: 9 },
  paperInput: { color: '#161922', backgroundColor: 'transparent', borderColor: '#d7d2c6' },
  paperInk: { color: '#161922' },
  paperInset: { backgroundColor: '#f3f1ea', borderColor: '#d7d2c6' },
  lyrics: { minHeight: 84, textAlignVertical: 'top' },
  bar: { padding: 10, gap: 6 },
  barLabel: { color: T.text3, fontFamily: F.num, fontSize: 11 },
  cell: { flex: 1, minHeight: 44, borderRadius: 7, borderWidth: 1, borderColor: T.border, backgroundColor: 'rgba(255,255,255,0.05)', alignItems: 'center', justifyContent: 'center' },
  paperCell: { backgroundColor: '#fff', borderColor: '#d7d2c6' },
  active: { backgroundColor: T.accent, borderColor: T.accent },
  stamp: { minHeight: 44, flexDirection: 'row', alignItems: 'center' },
  stampList: { gap: 6 },
  stampAction: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10 },
  chord: { backgroundColor: T.accentSoft, borderColor: T.accentBorder },
  paperChord: { backgroundColor: '#ece3cf', borderColor: '#bfa060' },
  tab: { padding: 12 },
  tabText: { lineHeight: 21 },
});
