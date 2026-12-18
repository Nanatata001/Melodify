import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassIconButton, GlassMoreMenu, GlassSegmented } from '@/components/v13/glass/controls';
import { GlassButton, GlassModal } from '@/components/v13/glass/primitives';
import { deleteScoreItem, recordScoreEdit } from '@/components/v13/score/editor-items';
import { useScoreAudition } from '@/components/v13/score/score-audition';
import { ScoreButton, ScoreSelect, scoreStyles } from '@/components/v13/score/score-controls';
import { ScoreEditorPanel } from '@/components/v13/score/score-editor-panel';
import { ScoreInputs } from '@/components/v13/score/score-inputs';
import {
  buildScoreItems, chordPitches, createScoreDemo, pitchName, scoreSections,
  scoreDurations, scoreFilters, scoreKeys, scoreShortcut, thaiPitch, type ScoreEntry,
} from '@/components/v13/score/score-model';
import { ScorePaper, ScoreSection } from '@/components/v13/score/score-paper';
import { ScorePlaybackSettings, stopScorePlayback, useScorePlayback } from '@/components/v13/score/score-playback-bar';
import { printScorePaper } from '@/components/v13/score/score-print';
import { scoreStrings } from '@/components/v13/score/strings';
import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { TabGuideModal } from '@/components/v13/score/tab-guide-modal';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { useI18n } from '@/lib/v13/i18n';
import { fretForSemitones } from '@/lib/music';
import { applySmartFingering, compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import { getActiveV13Project, getV13State, patchV13Ui, redoV13, undoV13, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { CompositionItem, StudioProject } from '@/types/v13';

const preferences = [
  ['auto', 'scoreFingerAuto'], ['open', 'scoreFingerOpen'], ['mid', 'scoreFingerMid'], ['high', 'scoreFingerHigh'],
] as const;
const scoreModes = [['edit', 'modeEdit'], ['paper', 'modePaper']] as const;

function newItemId() {
  return `score_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function ScoreScreen() {
  const project = useV13Store(getActiveV13Project);
  const { t } = useI18n();
  if (project) return <ScoreWorkspace key={project.id} project={project} />;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={scoreStyles.card}><Text style={scoreStyles.title}>{t('selectProject')}</Text></View>
    </ScrollView>
  );
}

function ScoreWorkspace({ project }: { project: StudioProject }) {
  const { t } = useI18n();
  const viewport = useWindowDimensions();
  const mobile = viewport.width < 768;
  const ui = useV13Store((s) => s.ui);
  const undoTop = useV13Store((s) => s.undoStack.at(-1));
  const canRedo = useV13Store((s) => s.redoStack.length > 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showTools, setToolsOpen] = useState(false);
  const toolsOpen = mobile && showTools;
  const [confirmReplace, setConfirmReplace] = useState<'clear' | 'demo' | null>(null);
  const [deletedSnapshot, setDeletedSnapshot] = useState<StudioProject>();
  const [toastText, setToastText] = useState('');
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
    const current = getActiveV13Project();
    if (current?.id !== project.id || !current.compositionItems.some((item) => item.id === id)) return;
    updateActiveV13Project((p) => deleteScoreItem(p, id));
    setDeletedSnapshot(getV13State().undoStack.at(-1));
    setToastText(t('sectionNoteDeleted'));
    setSelectedId((current) => current === id ? null : current);
    setStatus('');
  }, [project.id, t]);

  useEffect(() => {
    if (!deletedSnapshot) return;
    const timer = setTimeout(() => setDeletedSnapshot(undefined), 5000);
    return () => clearTimeout(timer);
  }, [deletedSnapshot]);

  const undo = () => {
    undoV13();
    setDeletedSnapshot(undefined);
    setStatus('');
  };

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
        const fret = fretForSemitones(item.midi - next.open[item.stringIdx + 1], p.instrument === 'phin');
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
    setConfirmReplace(null);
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
      if (guideOpen || confirmReplace || toolsOpen) return;
      if (event.code === 'Space') {
        event.stopPropagation();
        if (target instanceof HTMLElement && target.closest('button, a, [role="button"], [role="tab"], [role="radio"]')) return;
        event.preventDefault();
        if (!event.repeat) togglePlayback();
        return;
      }
      if (!canEdit) return;
      // ← → step through notes and Delete removes the selected one; buttons and radios keep their own arrows.
      if (selected && !(target instanceof HTMLElement && target.closest('[role="radio"], [role="tab"], [role="slider"]'))) {
        const notes = entries.filter(({ item }) => item.type === 'note');
        const at = notes.findIndex(({ item }) => item.id === selected.item.id);
        if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
          const next = notes[at + (event.code === 'ArrowLeft' ? -1 : 1)];
          event.preventDefault();
          if (next) selectEntry(next);
          return;
        }
        if ((event.code === 'Delete' || event.code === 'Backspace') && !event.repeat) {
          event.preventDefault();
          const after = notes[at + 1] ?? notes[at - 1];
          removeItem(selected.item.id);
          if (after) setSelectedId(after.item.id); // keep editing where the deleted note was
          return;
        }
      }
      if (event.repeat) return;
      const shortcut = scoreShortcut(event.code, event.shiftKey);
      if (!shortcut) return;
      event.preventDefault();
      if ('midi' in shortcut && shortcut.midi !== undefined) addNote(shortcut.midi);
      else if (shortcut.chord) addChord(shortcut.chord);
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [addChord, addNote, canEdit, confirmReplace, entries, guideOpen, removeItem, selectEntry, selected, togglePlayback, toolsOpen]));

  const lastItem = project.compositionItems.at(-1);
  const toolsLabel = t('scoreToolsTitle', 'เครื่องมือ');
  const modeOptions = scoreModes.map(([key, label]) => ({ key, label: t(label) }));
  const fingerOptions = preferences.map(([key, label]) => ({ key, label: t(label) }));
  const setPreference = (fingeringPref: typeof preference) => {
    patchV13Ui({ fingeringPref });
    setStatus('');
  };
  const addOpenNote = () => addNote(strings[0] ?? 64);
  const removeLast = () => { if (lastItem) removeItem(lastItem.id); };
  const redo = () => { redoV13(); setStatus(''); };
  const undoRedo = (
    <>
      <GlassIconButton style={styles.touch} icon={<Icon name="undo" size={17} color={T.text} />} label={t('btnUndo')}
        disabled={!undoTop} onPress={undo} />
      <GlassIconButton style={styles.touch} icon={<Icon name="redo" size={17} color={T.text} />} label={t('btnRedo')}
        disabled={!canRedo} onPress={redo} />
    </>
  );
  const noteTools = (
    <>
      <ScoreSelect label={t(scoreStrings.key)} value={project.musicalKey} options={scoreKeys.map(([id, key]) => [id, t(key)] as const)}
        onChange={(musicalKey) => updateActiveV13Project((p) => ({ ...p, musicalKey }))} />
      <ScoreSelect label={t(scoreStrings.duration)} value={duration} options={scoreDurations.map(([id, key]) => [id, t(key)] as const)} onChange={setDuration} />
      <GlassButton label={t('scoreAddRest')} variant="ghost" onPress={() => appendItem({ id: newItemId(), type: 'rest', dur: duration })} />
    </>
  );
  const viewTools = (
    <>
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
      <View style={scoreStyles.row}>
        <ScoreButton label="−" accessibilityLabel={t(scoreStrings.zoomOut)} disabled={zoom <= 80} onPress={() => setZoom((value) => value - 10)} />
        <Text style={scoreStyles.mono}>{zoom}%</Text>
        <ScoreButton label="+" accessibilityLabel={t(scoreStrings.zoomIn)} disabled={zoom >= 140} onPress={() => setZoom((value) => value + 10)} />
      </View>
    </>
  );
  const fingering = <GlassButton label={t('scoreSmartFingering')} variant="primary" disabled={!sheet.notes.length} onPress={smartFingering} />;
  const more = (
    <GlassMoreMenu style={styles.touch} label={t('btnMoreTools')} items={[
      { label: t('btnDemoPhin'), onPress: () => {
        setToolsOpen(false);
        if (lastItem) setConfirmReplace('demo');
        else replaceItems('demo');
      } },
      { label: t('scoreTabGuide'), onPress: () => { setToolsOpen(false); setGuideOpen(true); } },
      { label: t('btnClearNotes'), onPress: () => { setToolsOpen(false); setConfirmReplace('clear'); }, danger: true, disabled: !lastItem },
    ]} />
  );
  const hintValue = hoverPitch !== null ? `${thaiPitch(hoverPitch)} · ${pitchName(hoverPitch)}` : selected?.item.type === 'note'
    ? `${thaiPitch(selected.item.midi)} · ${pitchName(selected.item.midi)}${selected.note?.string ? ` · S${selected.note.string} F${selected.note.fret ?? '–'}` : ''}`
    : selected?.item.type === 'chord' ? selected.item.chord : '';
  return (
    <View style={styles.screen}>
      {mobile && (
        <View style={styles.mobileToolbar}>
          <GlassIconButton style={styles.touch} active={playing} label={t(playing ? 'btnStop' : 'btnPlayScore')}
            disabled={!canPlay && !playing} onPress={playing ? stopScorePlayback : togglePlayback}
            icon={<Text style={scoreStyles.title}>{playing ? '■' : '▶'}</Text>} />
          {undoRedo}
          {canEdit && (
            <>
              <GlassIconButton style={styles.touch} label={t('scoreAddNote', 'เพิ่มโน้ต')} onPress={addOpenNote}
                icon={<Text style={scoreStyles.title}>+</Text>} />
              <GlassIconButton style={styles.touch} label={t('scoreDelLast')} disabled={!lastItem} onPress={removeLast}
                icon={<Text style={scoreStyles.title}>−</Text>} />
            </>
          )}
          <ScoreButton label={toolsLabel} tone="goldSoft" style={styles.toolsButton} onPress={() => setToolsOpen(true)} />
        </View>
      )}
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, mobile && styles.mobileContent]} keyboardShouldPersistTaps="handled">
        <View style={styles.workspace} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {!mobile && (
            <View style={[scoreStyles.card, scoreStyles.row, styles.header]}>
              <GlassSegmented label={t('navScore')} value={ui.scoreMode} style={styles.segment}
                options={modeOptions}
                onChange={(scoreMode) => patchV13Ui({ scoreMode })} />
              <View style={scoreStyles.row}>
                {undoRedo}
                <GlassButton label={t('btnPrintA4')} onPress={print} />
              </View>
            </View>
          )}

          {!mobile && canEdit && (
            <View style={[scoreStyles.card, styles.toolbar]}>
              <View style={scoreStyles.row}>
                {noteTools}
                {viewTools}
                <GlassButton label={t('scoreDelLast')} variant="ghost" disabled={!lastItem} onPress={removeLast} />
                {more}
              </View>
              <View style={scoreStyles.row}>
                {fingering}
                <GlassSegmented label={t('scoreFingerPosition')} value={preference} style={styles.segment}
                  options={fingerOptions} onChange={setPreference} />
              </View>
            </View>
          )}

          {!mobile && (
            <View style={[scoreStyles.card, scoreStyles.row, styles.toolbar]}>
              <GlassButton label={t(playing ? 'btnPause' : 'btnPlayScore')} variant="primary"
                disabled={!canPlay && !playing} onPress={togglePlayback} />
              <GlassButton label={t('btnStop')} variant="ghost" onPress={stopScorePlayback} />
              <ScorePlaybackSettings guitar={guitar} mobile={false} />
            </View>
          )}
          {!mobile && canEdit && (
            <Pressable accessibilityRole="button" accessibilityLabel={t('inspectorReady')}
              accessibilityState={{ expanded: hintOpen }} onPress={() => { setHoverPitch(null); setHintOpen((open) => !open); }}
              style={styles.hint}>
              <Text style={[scoreStyles.muted, { flex: 1 }]}>{hintOpen ? t('inspectorReady') : t(scoreStrings.hint)}</Text>
              {hintOpen && !!hintValue && <Text style={[scoreStyles.mono, { color: T.accent }]}>{hintValue}</Text>}
              <Text style={[scoreStyles.mono, { color: T.accent }]}>{hintOpen ? '−' : '+'}</Text>
            </Pressable>
          )}

          {!!status && !toolsOpen && <Text accessibilityLiveRegion="polite" style={scoreStyles.muted}>{status}</Text>}
          <ScoreDocument
            project={project} sheet={sheet} entries={entries} paper={paper} compact={compact}
            zoom={zoom} selectedId={selectedId} selectedIndex={selected?.note?.index ?? null}
            sections={scoreSections(ui.scoreViewFilter, allFormats, paper)} displayMode={ui.tabDisplayMode}
            onMetadataChange={setMetadata} onAdd={addNote} onFirstNote={addOpenNote}
            onSelect={selectEntry} onRemove={removeItem} onHoverPitch={hintOpen ? setHoverPitch : undefined}
          />
          {canEdit && (
            <>
              {!!sheet.notes.length && (
                <ScoreEditorPanel project={project} selectedNoteIndex={selected?.note?.index ?? null}
                  onChangeSelected={setSelectedId} onRemove={removeItem} onMerged={() => {
                    setDeletedSnapshot(getV13State().undoStack.at(-1));
                    setToastText(t('scoreMergedTremolo', 'รวมเป็นกรอปิ๊กแล้ว'));
                  }} />
              )}
              <ScoreInputs guitar={guitar} tuning={tuning.id} strings={strings} scaleLock={ui.scaleLock} root={sheet.doPc}
                onTune={setTuning} onScale={(scaleLock) => patchV13Ui({ scaleLock })} onNote={addNote} onChord={addChord} />
            </>
          )}
        </View>
      </ScrollView>
      {deletedSnapshot && deletedSnapshot === undoTop && (
        <View pointerEvents="box-none" style={styles.toastPosition}>
          <View style={[scoreStyles.row, styles.toast]}>
            <Text accessibilityLiveRegion="polite" style={scoreStyles.title}>{toastText}</Text>
            <ScoreButton label={t('sectionUndo')} tone="goldSoft" onPress={() => {
              if (getV13State().undoStack.at(-1) === deletedSnapshot) undo();
            }} />
          </View>
        </View>
      )}
      {toolsOpen && (
        <GlassModal visible title={toolsLabel} onClose={() => setToolsOpen(false)}>
          <ScrollView style={{ maxHeight: viewport.height * 0.65 }} contentContainerStyle={styles.workspace}
            keyboardShouldPersistTaps="handled">
            {canEdit && (
              <>
                <Text accessibilityRole="header" style={scoreStyles.title}>{t('scoreToolsNotes', 'โน้ต')}</Text>
                <View style={scoreStyles.row}>{noteTools}</View>
              </>
            )}
            <Text accessibilityRole="header" style={scoreStyles.title}>{t('scoreToolsView', 'มุมมอง')}</Text>
            <View style={scoreStyles.row}>
              <ScoreSelect label={t('navScore')} value={ui.scoreMode} options={modeOptions.map(({ key, label }) => [key, label] as const)}
                onChange={(scoreMode) => patchV13Ui({ scoreMode })} />
              <GlassButton label={t('btnPrintA4')} onPress={() => { setToolsOpen(false); print(); }} />
              {canEdit && viewTools}
            </View>
            {canEdit && (
              <>
                <Text accessibilityRole="header" style={scoreStyles.title}>Smart Fingering</Text>
                <View style={scoreStyles.row}>
                  {fingering}
                  <ScoreSelect label={t('scoreFingerPosition')} value={preference}
                    options={fingerOptions.map(({ key, label }) => [key, label] as const)} onChange={setPreference} />
                </View>
              </>
            )}
            <Text accessibilityRole="header" style={scoreStyles.title}>{t('scoreToolsPlayback', 'การเล่น')}</Text>
            <View style={scoreStyles.row}><ScorePlaybackSettings guitar={guitar} mobile /></View>
            {canEdit && more}
            {!!status && <Text accessibilityLiveRegion="polite" style={scoreStyles.muted}>{status}</Text>}
          </ScrollView>
        </GlassModal>
      )}
      <TabGuideModal visible={guideOpen} onClose={() => setGuideOpen(false)} stringsCount={strings.length} />
      {confirmReplace && (
        <GlassModal visible title={confirmReplace === 'clear' ? t('confirmClearTitle') : t('scoreConfirmDemo', 'แทนที่โน้ตทั้งหมดด้วยเพลงตัวอย่างหรือไม่?')}
          onClose={() => setConfirmReplace(null)} footer={
            <View style={scoreStyles.row}>
              <ScoreButton label={t('btnCancel')} onPress={() => setConfirmReplace(null)} />
              <ScoreButton label={t(confirmReplace === 'clear' ? 'btnClearNotes' : 'btnDemoPhin')}
                tone="danger" onPress={() => replaceItems(confirmReplace)} />
            </View>
          }>
          {confirmReplace === 'clear' && <Text style={scoreStyles.muted}>{t(scoreStrings.clearConfirm)}</Text>}
        </GlassModal>
      )}
    </View>
  );
}

type ScoreDocumentProps = Omit<React.ComponentProps<typeof ScorePaper>, 'activeId' | 'children'> & {
  sheet: ReturnType<typeof compositionItemsToSheet>;
  selectedIndex: number | null;
  displayMode: 'tab_only' | 'tab_thai';
};

function ScoreDocument({ sheet, selectedIndex, displayMode, ...props }: ScoreDocumentProps) {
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
          <TabEngraving sheet={sheet} paper={paper} items={project.compositionItems} openMidi={Object.values(resolveTuning(project.instrument, project.tuning).open)} displayMode={displayMode}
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
  content: { paddingTop: 12, paddingBottom: 54, paddingHorizontal: 18 },
  mobileContent: { paddingTop: 8, paddingHorizontal: 10 },
  mobileToolbar: {
    ...scoreStyles.row, justifyContent: 'space-between', gap: 4, paddingHorizontal: 8, paddingVertical: 4,
    backgroundColor: T.bg, borderBottomWidth: 1, borderBottomColor: T.border,
  },
  touch: { width: 44, height: 44 },
  toolsButton: { paddingHorizontal: 7, flexShrink: 1 },
  toastPosition: { position: 'absolute', left: 10, right: 10, bottom: 12, alignItems: 'center' },
  toast: {
    backgroundColor: T.glassModal, borderWidth: 1, borderColor: T.borderStrong, borderRadius: 14,
    gap: 12, paddingVertical: 6, paddingHorizontal: 10,
  },
  workspace: { width: '100%', gap: 12 },
  header: { justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 11 },
  segment: { flexWrap: 'wrap', maxWidth: '100%' },
  toolbar: { padding: 10, borderRadius: 14 },
  hint: {
    ...scoreStyles.row, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8,
    borderWidth: 1, borderColor: T.border, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.04)',
  },
});
