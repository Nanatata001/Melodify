import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassIconButton, GlassMoreMenu, GlassSegmented } from '@/components/v13/glass/controls';
import { GlassButton, GlassModal } from '@/components/v13/glass/primitives';
import { recordScoreEdit } from '@/components/v13/score/editor-items';
import { useScoreAudition } from '@/components/v13/score/score-audition';
import { ScoreButton, ScoreSelect, scoreStyles } from '@/components/v13/score/score-controls';
import { ScoreEditorPanel } from '@/components/v13/score/score-editor-panel';
import { ScoreInputs } from '@/components/v13/score/score-inputs';
import {
  buildScoreItems, chordPitches, createScoreDemo, pitchName, scoreSections,
  scoreDurations, scoreFilters, scoreKeys, scoreShortcut, thaiPitch, type ScoreEntry,
} from '@/components/v13/score/score-model';
import { ScorePaper, ScoreSection } from '@/components/v13/score/score-paper';
import { ScorePlaybackBar, stopScorePlayback, useScorePlayback } from '@/components/v13/score/score-playback-bar';
import { printScorePaper } from '@/components/v13/score/score-print';
import { scoreStrings } from '@/components/v13/score/strings';
import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { TabGuideModal } from '@/components/v13/score/tab-guide-modal';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { useI18n } from '@/lib/v13/i18n';
import { applySmartFingering, compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import { getActiveV13Project, getV13State, patchV13Ui, redoV13, undoV13, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { CompositionItem, StudioProject } from '@/types/v13';

const preferences = [
  ['auto', 'scoreFingerAuto'], ['open', 'scoreFingerOpen'], ['mid', 'scoreFingerMid'], ['high', 'scoreFingerHigh'],
] as const;

function newItemId() {
  return `score_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function ScoreScreen() {
  const project = useV13Store(getActiveV13Project);
  const { width } = useWindowDimensions();
  const { t } = useI18n();
  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingHorizontal: width <= 768 ? 10 : 18 }]} keyboardShouldPersistTaps="handled">
      {project ? <ScoreWorkspace key={project.id} project={project} /> : (
        <View style={scoreStyles.card}><Text style={scoreStyles.title}>{t('selectProject')}</Text></View>
      )}
    </ScrollView>
  );
}

function ScoreWorkspace({ project }: { project: StudioProject }) {
  const { t } = useI18n();
  const ui = useV13Store((s) => s.ui);
  const canUndo = useV13Store((s) => s.undoStack.length > 0);
  const canRedo = useV13Store((s) => s.redoStack.length > 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [allFormats, setAllFormats] = useState(false);
  const [hintOpen, setHintOpen] = useState(true);
  const [hoverPitch, setHoverPitch] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const [duration, setDuration] = useState<number>(1);
  const [zoom, setZoom] = useState(100);
  const [width, setWidth] = useState(0);
  const pendingPrint = useRef<Window | null>(null);
  const [printRequest, setPrintRequest] = useState(0);
  const paper = ui.scoreMode === 'paper';
  const guitar = project.instrument === 'guitar';
  const compact = width < 740;
  const preference = ui.fingeringPref ?? 'auto';

  const sheet = useMemo(() => compositionItemsToSheet(project.compositionItems, {
    bpm: project.bpm, instrument: project.instrument, tuning: project.tuning,
    strings: project.strings, musicalKey: project.musicalKey, fingeringPref: preference,
  }), [project, preference]);
  const tuning = useMemo(() => resolveTuning(project.instrument, project.tuning), [project.instrument, project.tuning]);
  const strings = useMemo(() => Object.values(tuning.open), [tuning]);
  const entries = useMemo(() => buildScoreItems(project.compositionItems, sheet), [project.compositionItems, sheet]);
  const selected = entries.find(({ item }) => item.id === selectedId);
  const canEdit = !paper;
  const { play: audition, stop: stopAudition } = useScoreAudition(project.instrument);
  const { playing, togglePlayback, canPlay } = useScorePlayback(project, entries, audition, () => setStatus(t('clipLoadFailed')));
  useEffect(() => {
    if (!playing) stopAudition();
  }, [playing, stopAudition]);

  const appendItem = useCallback((item: CompositionItem) => {
    updateActiveV13Project((p) => recordScoreEdit(p, [...p.compositionItems, item], { op: 'insert', index: p.compositionItems.length }));
    setSelectedId(item.id);
    setStatus('');
  }, []);

  const addNote = useCallback((midi: number, position?: { stringIdx: number; fret: number }) => {
    appendItem({ id: newItemId(), type: 'note', midi, dur: duration, ...position, fingerLocked: position ? true : undefined });
    audition([midi]);
  }, [appendItem, audition, duration]);

  const addChord = useCallback((chord: string) => {
    appendItem({ id: newItemId(), type: 'chord', chord, dur: duration });
    audition(chordPitches(chord));
  }, [appendItem, audition, duration]);

  const selectEntry = useCallback((entry: ScoreEntry) => {
    setSelectedId(entry.item.id);
    if (entry.item.type === 'note') audition([entry.item.midi]);
    if (entry.item.type === 'chord') audition(chordPitches(entry.item.chord));
  }, [audition]);

  const removeItem = useCallback((id: string) => {
    updateActiveV13Project((p) => {
      const index = p.compositionItems.findIndex((item) => item.id === id);
      return recordScoreEdit(p, p.compositionItems.filter((item) => item.id !== id), { op: 'delete', index });
    });
    setSelectedId((current) => current === id ? null : current);
  }, []);

  const setMetadata = useCallback((field: 'title' | 'composer' | 'lyrics', value: string) => {
    updateActiveV13Project((p) => ({ ...p, [field]: value }), { recordUndo: false });
  }, []);

  const setTuning = useCallback((id: string) => {
    if (id === tuning.id) return;
    const next = resolveTuning(project.instrument, id);
    updateActiveV13Project((p) => ({
      ...p,
      tuning: id,
      lai: id === 'Gm' ? 'noi' : id === 'Am' ? 'yai' : p.lai,
      // Preserve pitch and keep the chosen string wherever that string still has the pitch.
      compositionItems: p.compositionItems.map((item) => {
        if (item.type !== 'note' || item.stringIdx === undefined) return item;
        const fret = item.midi - next.open[item.stringIdx + 1];
        return fret >= 0 && fret <= next.maxFret
          ? { ...item, fret }
          : { ...item, stringIdx: undefined, fret: undefined, fingerLocked: undefined };
      }),
    }));
  }, [project.instrument, tuning.id]);

  const smartFingering = () => {
    const before = project.compositionItems;
    const after = applySmartFingering(before, { instrument: project.instrument, tuning: project.tuning, preference });
    const changed = after.filter((item, i) => item !== before[i]).length;
    const locked = before.filter((item) => item.type === 'note' && item.fingerLocked).length;
    if (changed) updateActiveV13Project((p) => ({ ...p, compositionItems: after }));
    setStatus(changed
      ? `${t('scoreFingerDone')} ${changed} ${t('scoreNotesUnit')}${locked ? ` · ${t('scoreFingerKeptLocked')} ${locked}` : ''}`
      : t('scoreFingerNoChange'));
  };

  const replaceItems = (action: 'clear' | 'demo') => {
    if (getV13State().transport.playing) stopScorePlayback();
    const demo = action === 'demo';
    const items = demo ? createScoreDemo(newItemId) : [];
    updateActiveV13Project((p) => recordScoreEdit(p, items, { op: action, index: 0 }));
    setSelectedId(null);
    setConfirmClear(false);
    setStatus(demo ? t('scoreDemoLoaded') : '');
  };

  const print = () => {
    patchV13Ui({ scoreMode: 'paper' });
    if (Platform.OS === 'web') {
      const popup = window.open('', '_blank', 'width=900,height=760');
      if (popup) {
        popup.opener = null;
        pendingPrint.current = popup;
        setPrintRequest((request) => request + 1);
        return;
      }
    }
    router.push('/publish');
  };

  useEffect(() => {
    if (!printRequest || !paper) return;
    const popup = pendingPrint.current;
    pendingPrint.current = null;
    if (!popup) return;
    const showExport = () => {
      popup.close();
      router.push('/publish');
    };
    void printScorePaper(popup).then((printed) => {
      if (!printed && !popup.closed) showExport();
    }, showExport);
  }, [paper, printRequest]);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'web') return;
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable
        || target.closest('input, textarea, select, [role="textbox"], [role="menuitem"]'))) return;
      if (guideOpen || confirmClear) return;
      if (event.code === 'Space') {
        event.stopPropagation();
        if (target instanceof HTMLElement && target.closest('button, a, [role="button"], [role="tab"], [role="radio"]')) return;
        event.preventDefault();
        if (!event.repeat) togglePlayback();
        return;
      }
      if (!canEdit || event.repeat) return;
      const shortcut = scoreShortcut(event.code, event.shiftKey);
      if (!shortcut) return;
      event.preventDefault();
      if ('midi' in shortcut && shortcut.midi !== undefined) addNote(shortcut.midi);
      else if (shortcut.chord) addChord(shortcut.chord);
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [addChord, addNote, canEdit, confirmClear, guideOpen, togglePlayback]));

  const lastItem = project.compositionItems.at(-1);
  const hintValue = hoverPitch !== null ? `${thaiPitch(hoverPitch)} · ${pitchName(hoverPitch)}` : selected?.item.type === 'note'
    ? `${thaiPitch(selected.item.midi)} · ${pitchName(selected.item.midi)}${selected.note?.string ? ` · S${selected.note.string} F${selected.note.fret ?? '–'}` : ''}`
    : selected?.item.type === 'chord' ? selected.item.chord : '';
  return (
    <View style={styles.workspace} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={[scoreStyles.card, scoreStyles.row, styles.header]}>
        <GlassSegmented label={t('navScore')} value={ui.scoreMode} style={styles.segment}
          options={[{ key: 'edit', label: t('modeEdit') }, { key: 'paper', label: t('modePaper') }]}
          onChange={(scoreMode) => patchV13Ui({ scoreMode })} />
        <View style={scoreStyles.row}>
          <GlassIconButton icon={<Icon name="undo" size={17} color={T.text} />} label={t('btnUndo')}
            disabled={!canUndo} onPress={() => { undoV13(); setStatus(''); }} />
          <GlassIconButton icon={<Icon name="redo" size={17} color={T.text} />} label={t('btnRedo')}
            disabled={!canRedo} onPress={() => { redoV13(); setStatus(''); }} />
          <GlassButton label={t('btnPrintA4')} onPress={print} />
        </View>
      </View>

      {canEdit && (
        <View style={[scoreStyles.card, styles.toolbar]}>
          <View style={scoreStyles.row}>
            <ScoreSelect label={t(scoreStrings.key)} value={project.musicalKey} options={scoreKeys.map(([id, key]) => [id, t(key)] as const)}
              onChange={(musicalKey) => updateActiveV13Project((p) => ({ ...p, musicalKey }))} />
            <ScoreSelect label={t(scoreStrings.duration)} value={duration} options={scoreDurations.map(([id, key]) => [id, t(key)] as const)} onChange={setDuration} />
            <ScoreSelect label={t(scoreStrings.layers)} value={allFormats ? 'allFormats' : ui.scoreViewFilter}
              options={[
                ['all', t('scoreViewRecommended', 'มุมมองแนะนำ')],
                ...scoreFilters.map(([id, key]) => [id, t(key)] as const),
                ['allFormats', t('viewAll')],
              ]}
              onChange={(filter) => {
                setAllFormats(filter === 'allFormats');
                patchV13Ui({ scoreViewFilter: filter === 'allFormats' ? 'all' : filter });
              }} />
            <GlassButton label={t('scoreAddRest')} variant="ghost" onPress={() => appendItem({ id: newItemId(), type: 'rest', dur: duration })} />
            <GlassButton label={t('scoreDelLast')} variant="ghost" disabled={!lastItem} onPress={() => lastItem && removeItem(lastItem.id)} />
            <GlassMoreMenu label={t('btnMoreTools')} items={[
              { label: t('btnDemoPhin'), onPress: () => replaceItems('demo') },
              { label: t('scoreTabGuide'), onPress: () => setGuideOpen(true) },
              { label: t('btnClearNotes'), onPress: () => setConfirmClear(true), danger: true, disabled: !lastItem },
            ]} />
            <View style={[scoreStyles.row, { marginLeft: 'auto' }]}>
              <ScoreButton label="−" accessibilityLabel={t(scoreStrings.zoomOut)} disabled={zoom <= 80} onPress={() => setZoom((value) => value - 10)} />
              <Text style={scoreStyles.mono}>{zoom}%</Text>
              <ScoreButton label="+" accessibilityLabel={t(scoreStrings.zoomIn)} disabled={zoom >= 140} onPress={() => setZoom((value) => value + 10)} />
            </View>
          </View>
          <View style={scoreStyles.row}>
            <GlassButton label={t('scoreSmartFingering')} variant="primary" disabled={!sheet.notes.length} onPress={smartFingering} />
            <GlassSegmented label={t('scoreFingerPosition')} value={preference} style={styles.segment}
              options={preferences.map(([key, label]) => ({ key, label: t(label) }))}
              onChange={(fingeringPref) => { patchV13Ui({ fingeringPref }); setStatus(''); }} />
          </View>
        </View>
      )}

      <ScorePlaybackBar guitar={guitar} playing={playing} canPlay={canPlay} togglePlayback={togglePlayback} />
      {canEdit && (
        <Pressable accessibilityRole="button" accessibilityLabel={t('inspectorReady')}
          accessibilityState={{ expanded: hintOpen }} onPress={() => { setHoverPitch(null); setHintOpen((open) => !open); }}
          style={styles.hint}>
          <Text style={[scoreStyles.muted, { flex: 1 }]}>{hintOpen ? t('inspectorReady') : t(scoreStrings.hint)}</Text>
          {hintOpen && !!hintValue && <Text style={[scoreStyles.mono, { color: T.accent }]}>{hintValue}</Text>}
          <Text style={[scoreStyles.mono, { color: T.accent }]}>{hintOpen ? '−' : '+'}</Text>
        </Pressable>
      )}

      {!!status && <Text accessibilityLiveRegion="polite" style={scoreStyles.muted}>{status}</Text>}
      <ScoreDocument
        project={project} sheet={sheet} entries={entries} paper={paper} compact={compact}
        zoom={zoom} selectedId={selectedId} selectedIndex={selected?.note?.index ?? null}
        sections={scoreSections(ui.scoreViewFilter, allFormats, paper)} displayMode={ui.tabDisplayMode} stringsCount={strings.length}
        onMetadataChange={setMetadata} onAdd={addNote} onFirstNote={() => addNote(strings[0] ?? 64)}
        onSelect={selectEntry} onRemove={removeItem} onHoverPitch={hintOpen ? setHoverPitch : undefined}
      />
      {canEdit && (
        <>
          {!!sheet.notes.length && (
            <ScoreEditorPanel project={project} selectedNoteIndex={selected?.note?.index ?? null} onChangeSelected={setSelectedId} />
          )}
          <ScoreInputs guitar={guitar} tuning={tuning.id} strings={strings} scaleLock={ui.scaleLock} root={sheet.doPc}
            onTune={setTuning} onScale={(scaleLock) => patchV13Ui({ scaleLock })} onNote={addNote} onChord={addChord} />
        </>
      )}
      <TabGuideModal visible={guideOpen} onClose={() => setGuideOpen(false)} stringsCount={strings.length} />
      {confirmClear && (
        <GlassModal visible title={t('confirmClearTitle')}
          onClose={() => setConfirmClear(false)} footer={
            <View style={scoreStyles.row}>
              <ScoreButton label={t('btnCancel')} onPress={() => setConfirmClear(false)} />
              <ScoreButton label={t('btnClearNotes')} tone="danger" onPress={() => replaceItems('clear')} />
            </View>
          }>
          <Text style={scoreStyles.muted}>{t(scoreStrings.clearConfirm)}</Text>
        </GlassModal>
      )}
    </View>
  );
}

type ScoreDocumentProps = Omit<React.ComponentProps<typeof ScorePaper>, 'activeId' | 'children'> & {
  sheet: ReturnType<typeof compositionItemsToSheet>;
  selectedIndex: number | null;
  displayMode: 'tab_only' | 'tab_thai';
  stringsCount: number;
};

function ScoreDocument({ sheet, selectedIndex, displayMode, stringsCount, ...props }: ScoreDocumentProps) {
  const { t } = useI18n();
  const transport = useV13Store((s) => s.transport);
  const { paper, project, entries, sections, onSelect } = props;
  const playhead = transport.currentTimeSec * 1000 + transport.offsetMs;
  const active = !paper && transport.playing ? entries.find(({ item, startMs, endMs }) =>
    item.type !== 'chord' && startMs <= playhead && endMs > playhead) : undefined;
  const selectNote = (index: number | null) => {
    const entry = index === null ? undefined : entries.find(({ note }) => note?.index === index);
    if (entry) onSelect(entry);
  };
  const tabNumber = sections.indexOf('engraving') + 1;
  const time = !paper && transport.playing ? transport.currentTimeSec : -1;
  const offset = !paper && transport.playing ? transport.offsetMs : 0;
  return (
    <ScorePaper {...props} activeId={active?.item.id}>
      {tabNumber > 0 && (
        <ScoreSection id="engraving" number={tabNumber} label={t('tabOnly')} paper={paper}>
          {!paper && (
            <View style={scoreStyles.row}>
              {(['tab_only', 'tab_thai'] as const).map((tabDisplayMode) => (
                <ScoreButton key={tabDisplayMode} label={t(tabDisplayMode === 'tab_only' ? 'tabOnly' : 'tabThai')}
                  selected={displayMode === tabDisplayMode} tone={displayMode === tabDisplayMode ? 'goldSoft' : 'plain'}
                  onPress={() => patchV13Ui({ tabDisplayMode })} />
              ))}
            </View>
          )}
          <TabEngraving sheet={sheet} paper={paper} items={project.compositionItems} stringsCount={stringsCount} displayMode={displayMode}
            currentTimeSec={time} offsetMs={offset} selectedNoteIndex={paper ? null : selectedIndex}
            onSelectNote={paper ? undefined : selectNote} />
        </ScoreSection>
      )}
      <ScoreSection id="thai-table" number={sections.indexOf('thai-table') + 1} label={t('thaiTable')} paper={paper}>
        <Thai8RoomTable sheet={sheet} paper={paper} currentTimeSec={time} offsetMs={offset}
          selectedNoteIndex={paper ? null : selectedIndex} onPressCell={paper ? undefined : selectNote} />
      </ScoreSection>
    </ScorePaper>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: T.bg },
  content: { paddingTop: 12, paddingBottom: 54 },
  workspace: { width: '100%', gap: 12 },
  header: { justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 11 },
  segment: { flexWrap: 'wrap', maxWidth: '100%' },
  toolbar: { padding: 10, borderRadius: 14 },
  hint: {
    ...scoreStyles.row, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8,
    borderWidth: 1, borderColor: T.border, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.04)',
  },
});
