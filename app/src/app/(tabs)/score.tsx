import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { FadeIn } from '@/components/ui/motion';
import { GlassIconButton, GlassMoreMenu, GlassSegmented } from '@/components/v13/glass/controls';
import { GlassButton, GlassModal } from '@/components/v13/glass/primitives';
import { deleteScoreItem, insertNoteAt, recordScoreEdit } from '@/components/v13/score/editor-items';
import { placeTick, useScoreAudition } from '@/components/v13/score/score-audition';
import { PhraseBar, stepPhrase, togglePhraseLoop } from '@/components/v13/score/phrase-bar';
import { phraseNotes, splitPhrases } from '@/components/v13/score/phrases';
import { ScoreButton, ScoreSelect, scoreStyles } from '@/components/v13/score/score-controls';
import { ScoreEditorPanel, useNoteMutations } from '@/components/v13/score/score-editor-panel';
import { revealTime, useFollowPlayhead } from '@/components/v13/score/score-follow';
import { ScoreShortcutsModal } from '@/components/v13/score/score-shortcuts-modal';
import { loopBar, PlayButton, ScoreTransport, useClipWave } from '@/components/v13/score/score-transport';
import { ScoreInputs } from '@/components/v13/score/score-inputs';
import {
  buildScoreItems, createScoreDemo, scoreSections, scoreView,
  scaleFor, scoreDurations, scoreKeys, scoreShortcut, type ScoreEntry,
} from '@/components/v13/score/score-model';
import { ScorePaper, ScoreSection } from '@/components/v13/score/score-paper';
import { ScorePlaybackSettings, seekScorePlayback, stopScorePlayback, useScorePlayback } from '@/components/v13/score/score-playback-bar';
import { printScorePaper } from '@/components/v13/score/score-print';
import { scoreStrings } from '@/components/v13/score/strings';
import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { TabGuideModal } from '@/components/v13/score/tab-guide-modal';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { MissingAudio } from '@/components/v13/studio/missing-audio';
import { VideoDock } from '@/components/v13/studio/video-dock';
import { PracticeSplit } from '@/components/v13/score/practice-split';
import { onWidth, useLayout } from '@/hooks/use-layout';
import { useI18n } from '@/lib/v13/i18n';
import { fretForSemitones } from '@/lib/music';
import { applySmartFingering, chordPitches, compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import { getActiveV13Project, getV13State, patchV13Prefs, patchV13Ui, redoV13, undoV13, updateActiveV13Project, useV13Store, useV13StoreLive } from '@/state/v13-store';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { CompositionItem, StudioProject } from '@/types/v13';

const preferences = [
  ['auto', 'scoreFingerAuto'], ['open', 'scoreFingerOpen'], ['mid', 'scoreFingerMid'], ['high', 'scoreFingerHigh'],
] as const;
const scoreModes = [['practice', 'modePractice'], ['edit', 'modeEdit'], ['paper', 'modePaper']] as const;
/** from this width the note editor sits beside the score instead of in a bottom sheet */
const SIDE_PANEL_MIN = 1100;

/** Web: when the focused button goes away with its note, the nearest button still there takes the focus. */
function keepFocus() {
  if (Platform.OS !== 'web') return;
  const focused = document.activeElement;
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('[role="button"]'));
  const at = buttons.findIndex((el) => el === focused);
  if (at >= 0) requestAnimationFrame(() => {
    if (!focused?.isConnected) [...buttons.slice(at + 1), ...buttons.slice(0, at).reverse()].find((el) => el.isConnected)?.focus();
  });
}

function newItemId() {
  return `score_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function ScoreScreen() {
  // Playback runs from this screen even while hidden, so a project switch or a start elsewhere must bring in the latest project.
  useV13StoreLive((s) => `${getActiveV13Project(s)?.id}:${s.transport.playing}`);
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
  const viewport = useLayout();
  const mobile = viewport.width < 768;
  const sideways = viewport.isSideways;
  const ui = useV13Store((s) => s.ui);
  const undoTop = useV13Store((s) => s.undoStack.at(-1));
  const canRedo = useV13Store((s) => s.redoStack.length > 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showTools, setToolsOpen] = useState(false);
  const toolsOpen = showTools;
  const [confirmReplace, setConfirmReplace] = useState<'clear' | 'demo' | null>(null);
  const [deletedSnapshot, setDeletedSnapshot] = useState<StudioProject>();
  const [toastText, setToastText] = useState('');
  const [allFormats, setAllFormats] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [status, setStatus] = useState('');
  const [duration, setDuration] = useState<number>(1);
  const [zoom, setZoom] = useState(100);
  // A guess until measured: the page is drawn out of sight first, and a right guess means no second layout on opening.
  const [width, setWidth] = useState(() => viewport.width - (mobile ? 20 : 36)
    - (ui.scoreMode === 'edit' && viewport.width >= SIDE_PANEL_MIN ? 392 : 0));
  const pendingPrint = useRef<Window | null>(null);
  const [printRequest, setPrintRequest] = useState(0);
  const paper = ui.scoreMode === 'paper';
  const practice = ui.scoreMode === 'practice';
  const sidePanel = viewport.width >= SIDE_PANEL_MIN;
  const guitar = project.instrument === 'guitar';
  const view = scoreView(ui.scoreViewFilter, guitar);
  const compact = width < 740;
  const preference = useV13Store((s) => s.prefs.fingeringPref ?? 'auto');

  const sheet = useMemo(() => compositionItemsToSheet(project.compositionItems, {
    bpm: project.bpm, instrument: project.instrument, tuning: project.tuning,
    strings: project.strings, musicalKey: project.musicalKey, fingeringPref: preference, capo: project.capo,
  }), [project.compositionItems, project.bpm, project.instrument, project.tuning, project.strings, project.musicalKey, project.capo, preference]);
  const tuning = useMemo(() => resolveTuning(project.instrument, project.tuning, project.capo), [project.instrument, project.tuning, project.capo]);
  const strings = useMemo(() => Object.values(tuning.open), [tuning]);
  const entries = useMemo(() => buildScoreItems(project.compositionItems, sheet), [project.compositionItems, sheet]);
  const selected = entries.find(({ item }) => item.id === selectedId);
  const canEdit = ui.scoreMode === 'edit';
  const { play: audition, stop: stopAudition } = useScoreAudition(project.instrument);
  const { playing, togglePlayback, canPlay } = useScorePlayback(project, entries, audition, () => setStatus(t('clipLoadFailed')));
  useEffect(() => {
    if (!playing) stopAudition();
  }, [playing, stopAudition]);
  const noteEntries = useMemo(() => entries.filter(({ item }) => item.type === 'note'), [entries]);
  const sorted = useMemo(() => phraseNotes(entries), [entries]);
  const phrases = useMemo(() => splitPhrases(sorted, project.bpm, project.phraseCuts), [sorted, project.bpm, project.phraseCuts]);
  const unsureEntries = useMemo(() => noteEntries.filter(({ item }) => item.type === 'note' && item.unsure), [noteEntries]);
  const selectedNoteIndex = selected?.note?.index ?? null;
  const mutations = useNoteMutations(project, canEdit ? selectedNoteIndex : null, sheet);
  const clip = project.layers.flatMap((layer) => layer.clips).find((c) => c.peaks?.length);
  const wave = useClipWave(clip);
  const hasAudio = !!project.sourceAudioUri || project.layers.some((layer) => layer.clips.some(({ uri }) => uri));
  const durationSec = Math.max(entries.reduce((end, e) => Math.max(end, e.endMs), 0) / 1000, clip?.duration ?? 0);

  const appendItem = useCallback((item: CompositionItem, slot?: number) => {
    updateActiveV13Project((p) => {
      const items = item.type === 'note' && slot !== undefined
        ? insertNoteAt(p.compositionItems, p.bpm, item, slot) : [...p.compositionItems, item];
      return recordScoreEdit(p, items, { op: 'insert', index: items.findIndex(({ id }) => id === item.id) });
    });
    setSelectedId(item.id);
    setStatus('');
  }, []);

  const addNote = useCallback((midi: number, position?: { stringIdx: number; fret: number }, slot?: number) => {
    appendItem({ id: newItemId(), type: 'note', midi, dur: duration, userEdited: true, ...position, fingerLocked: position ? true : undefined }, slot);
    audition([midi]);
    placeTick();
  }, [appendItem, audition, duration]);
  const addStaffNote = useCallback((midi: number, slot?: number) => addNote(midi, undefined, slot), [addNote]);

  const addChord = useCallback((chord: string) => {
    appendItem({ id: newItemId(), type: 'chord', chord, dur: duration });
    audition(chordPitches(chord));
    placeTick();
  }, [appendItem, audition, duration]);

  const selectEntry = useCallback((entry: ScoreEntry) => {
    setSelectedId(entry.item.id);
    // like the old practice page: tapping a note moves the playhead there, so ▶ starts from it
    if (!getV13State().transport.playing) seekScorePlayback(entry.startMs / 1000);
    if (entry.item.type === 'note') audition([entry.item.midi]);
    if (entry.item.type === 'chord') audition(chordPitches(entry.item.chord));
  }, [audition]);

  /** Next note the AI was unsure of after the selection (wrapping), or the first one. */
  const nextUnsure = useCallback((afterId?: string) => {
    if (!unsureEntries.length) return;
    const from = noteEntries.findIndex(({ item }) => item.id === (afterId ?? selectedId));
    const next = unsureEntries.find((e) => noteEntries.indexOf(e) > from && e.item.id !== afterId) ?? unsureEntries[0];
    if (getV13State().ui.scoreMode !== 'edit') patchV13Ui({ scoreMode: 'edit' });
    selectEntry(next);
  }, [noteEntries, selectEntry, selectedId, unsureEntries]);
  const unsureAt = unsureEntries.findIndex(({ item }) => item.id === selectedId);
  const review = unsureEntries.length ? {
    index: Math.max(0, unsureAt), total: unsureEntries.length, onNext: () => nextUnsure(selectedId ?? undefined),
  } : undefined;

  const removeItem = useCallback((id: string) => {
    const current = getActiveV13Project();
    if (current?.id !== project.id || !current.compositionItems.some((item) => item.id === id)) return;
    keepFocus();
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
    const next = resolveTuning(project.instrument, id, project.capo);
    updateActiveV13Project((p) => ({
      ...p,
      tuning: id,
      lai: id === 'Gm' ? 'noi' : id === 'Am' ? 'yai' : p.lai,
      // Preserve pitch and keep the chosen string wherever that string still has the pitch.
      compositionItems: p.compositionItems.map((item) => {
        if (item.type !== 'note' || item.stringIdx === undefined) return item;
        const fret = fretForSemitones(item.midi - next.open[item.stringIdx + 1], p.instrument !== 'guitar');
        return Number.isInteger(fret) && fret >= 0 && fret <= next.maxFret
          ? { ...item, fret }
          : { ...item, stringIdx: undefined, fret: undefined, fingerLocked: undefined };
      }),
    }));
  }, [project.instrument, project.capo, tuning.id]);

  const smartFingering = () => {
    const before = project.compositionItems;
    const after = applySmartFingering(before, { instrument: project.instrument, tuning: project.tuning, capo: project.capo, bpm: project.bpm, preference });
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
      if (event.defaultPrevented || event.altKey || event.isComposing) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable
        || target.closest('input, textarea, select, [role="textbox"], [role="menuitem"]'))) return;
      const help = event.key === '?';
      if (shortcutsOpen) {
        if (help || event.key === 'Escape') { event.preventDefault(); setShortcutsOpen(false); }
        return;
      }
      if (guideOpen || confirmReplace || toolsOpen || document.querySelector('[role="dialog"]')) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod) {
        if (!canEdit || (event.code !== 'KeyZ' && !(event.ctrlKey && event.code === 'KeyY'))) return;
        event.preventDefault();
        if (event.code === 'KeyY' || event.shiftKey) { redoV13(); } else { undoV13(); setDeletedSnapshot(undefined); }
        return;
      }
      if (help) { event.preventDefault(); setShortcutsOpen(true); return; }
      if (event.code === 'Space') {
        event.stopPropagation();
        if (target instanceof HTMLElement && target.closest('button, a, [role="button"], [role="tab"], [role="radio"]')) return;
        event.preventDefault();
        if (!event.repeat) togglePlayback();
        return;
      }
      if (event.code === 'Escape' && selected) { event.preventDefault(); setSelectedId(null); return; }
      if (event.code === 'KeyN' && unsureEntries.length) { event.preventDefault(); if (!event.repeat) nextUnsure(); return; }
      if (practice && (event.code === 'ArrowLeft' || event.code === 'ArrowRight' || event.code === 'KeyL')) {
        if (target instanceof HTMLElement && target.closest('[role="radio"], [role="tab"], [role="slider"]')) return;
        event.preventDefault();
        if (event.code === 'KeyL') { if (!event.repeat) togglePhraseLoop(phrases, project.bpm); }
        else stepPhrase(phrases, event.code === 'ArrowLeft' ? -1 : 1, project.bpm);
        return;
      }
      if (!canEdit) return;
      // With a note selected the keys edit it (old purple editor); buttons and radios keep their own arrows.
      if (selected?.item.type === 'note' && !(target instanceof HTMLElement && target.closest('[role="radio"], [role="tab"], [role="slider"]'))) {
        const item = selected.item;
        const at = noteEntries.findIndex((e) => e.item.id === item.id);
        const code = event.code;
        const handled = (fn: () => void) => { event.preventDefault(); fn(); };
        if (code === 'ArrowLeft' || code === 'ArrowRight') {
          const next = noteEntries[at + (code === 'ArrowLeft' ? -1 : 1)];
          return handled(() => { if (next) selectEntry(next); });
        }
        if (code === 'ArrowUp' || code === 'ArrowDown') {
          return handled(() => mutations.mutate({ midi: Math.max(36, Math.min(96, item.midi + (code === 'ArrowUp' ? 1 : -1))) }));
        }
        if ((code === 'Delete' || code === 'Backspace') && !event.repeat) {
          const after = noteEntries[at + 1] ?? noteEntries[at - 1];
          return handled(() => {
            removeItem(item.id);
            if (after) setSelectedId(after.item.id); // keep editing where the deleted note was
          });
        }
        if (event.repeat) return;
        const digit = /^Digit([1-6])$/.exec(code);
        if (digit && Number(digit[1]) <= strings.length) {
          const s = Number(digit[1]);
          const fret = fretForSemitones(item.midi - tuning.open[s], !guitar);
          // only strings that can sound this pitch
          if (Number.isFinite(fret) && fret >= 0 && fret <= tuning.maxFret) return handled(() => mutations.mutate({ stringIdx: s - 1 }));
        }
        const tag = code === 'KeyH' ? 'h' : code === 'KeyP' ? 'p' : code === 'KeyV' ? '~' : null;
        if (tag) return handled(() => mutations.mutate({ tag: item.tag === tag ? null : tag }));
        if (code === 'KeyT') return handled(() => mutations.mutate({ tremolo: !item.tremolo }));
        if (code === 'BracketLeft' || code === 'BracketRight') return handled(() => mutations.move(code === 'BracketLeft' ? -1 : 1));
        if (code === 'Enter' || code === 'NumpadEnter') {
          if (target instanceof HTMLElement && target.closest('button, a, [role="button"]')) return;
          return handled(() => {
            if (item.unsure) mutations.confirm();
            if (unsureEntries.length) nextUnsure(item.id);
            else if (noteEntries[at + 1]) selectEntry(noteEntries[at + 1]);
          });
        }
        return; // a selected note owns the letter keys: never insert a stray note while editing
      }
      if (event.repeat) return;
      const shortcut = scoreShortcut(event.code, event.shiftKey, sheet.doMidi);
      if (!shortcut) return;
      event.preventDefault();
      if ('midi' in shortcut && shortcut.midi !== undefined) addNote(shortcut.midi);
      else if (shortcut.chord) addChord(shortcut.chord);
      // Continue entering notes until the user explicitly selects one for editing.
      setSelectedId(null);
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [addChord, addNote, canEdit, confirmReplace, guideOpen, guitar, mutations, nextUnsure, noteEntries, phrases, practice, project.bpm, removeItem,
    selectEntry, selected, sheet.doMidi, shortcutsOpen, strings.length, togglePlayback, toolsOpen, tuning, unsureEntries.length]));

  const lastItem = project.compositionItems.at(-1);
  const toolsLabel = t('scoreToolsTitle', 'เครื่องมือ');
  const modeOptions = scoreModes.map(([key, label]) => ({ key, label: t(label) }));
  const fingerOptions = preferences.map(([key, label]) => ({ key, label: t(label) }));
  const setPreference = (fingeringPref: typeof preference) => {
    patchV13Prefs({ fingeringPref });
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
  const sections = scoreSections(view, allFormats, paper, canEdit);
  // The buttons change at once; the long sheet redraws right after, without holding them up.
  // Not while playing: every clock tick restarts a deferred draw, until React forces it through in one long freeze 5 s later.
  const laterView = useDeferredValue(view);
  const laterAllFormats = useDeferredValue(allFormats);
  const laterZoom = useDeferredValue(zoom);
  const sheetView = playing ? view : laterView;
  const sheetAllFormats = playing ? allFormats : laterAllFormats;
  const sheetZoom = playing ? zoom : laterZoom;
  const sheetSections = scoreSections(sheetView, sheetAllFormats, paper, canEdit);
  const zoomControl = sections.includes('staff') && (
    <View style={scoreStyles.row}>
      <GlassIconButton style={styles.touch} icon={<Icon name="zoom-out" size={17} color={T.text} />} label={t(scoreStrings.zoomOut)}
        disabled={zoom <= 80} onPress={() => setZoom((value) => value - 10)} />
      <Text style={scoreStyles.mono}>{zoom}%</Text>
      <GlassIconButton style={styles.touch} icon={<Icon name="zoom-in" size={17} color={T.text} />} label={t(scoreStrings.zoomIn)}
        disabled={zoom >= 140} onPress={() => setZoom((value) => value + 10)} />
    </View>
  );
  const viewBar = !paper && (
    <View style={[scoreStyles.row, styles.viewBar]}>
      <GlassSegmented label={t(scoreStrings.layers)} value={allFormats ? 'allFormats' : view} style={styles.segment}
        options={([['staff', 'scoreViewStaff'], ['tab', 'scoreViewTab'], ['thai', 'scoreViewThai'], ['allFormats', 'scoreViewAll']] as const)
          .map(([key, label]) => ({ key, label: t(label) }))}
        onChange={(next) => {
          setAllFormats(next === 'allFormats');
          if (next !== 'allFormats') patchV13Ui({ scoreViewFilter: next });
        }} />
      {!mobile && zoomControl}
    </View>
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
  const editorProps = {
    project, sheet, selectedNoteIndex, onChangeSelected: setSelectedId, onRemove: removeItem, review,
    onMerged: () => {
      setDeletedSnapshot(getV13State().undoStack.at(-1));
      setToastText(t('scoreMergedTremolo', 'รวมเป็นกรอปิ๊กแล้ว'));
    },
  };
  const editing = canEdit && !!sheet.notes.length;
  const sheetEditor = editing && !sidePanel && selected?.item.type === 'note';
  // Practice splits the area between score and clip; the divider sets which side is bigger.
  const videoSplit = practice && !!project.refVideo && !project.videoHidden;
  const loopBars = useV13Store((s) => {
    const barSec = project.bpm > 0 ? 240 / project.bpm : 2;
    const { loopOn, loopA, loopB } = s.transport;
    return loopOn ? `${Math.floor(loopA / barSec + 1e-6)}:${Math.max(0, Math.ceil(loopB / barSec - 1e-6) - 1)}` : '';
  });
  const loopRange = useMemo(() => (loopBars ? loopBars.split(':').map(Number) as [number, number] : null), [loopBars]);
  const pressBar = useCallback((bar: number) => loopBar(bar, project.bpm), [project.bpm]);
  const unsureButton = unsureEntries.length > 0 && !paper && (
    <GlassButton variant="secondary" label={t('scoreNextUnsure', { count: unsureEntries.length })} onPress={() => nextUnsure()} />
  );
  const mobileToolbar = mobile && (
    <View style={styles.mobileToolbar}>
      <GlassSegmented label={t('navScore')} value={ui.scoreMode} style={styles.mobileSegment}
        options={modeOptions} onChange={(scoreMode) => patchV13Ui({ scoreMode })} />
      {canEdit && undoRedo}
      {canEdit && (
        <>
          <GlassIconButton style={styles.touch} label={t('scoreAddNote', 'เพิ่มโน้ต')} onPress={addOpenNote}
            icon={<Text style={scoreStyles.title}>+</Text>} />
          <GlassIconButton style={styles.touch} label={t('scoreDelLast')} disabled={!lastItem} onPress={removeLast}
            icon={<Text style={scoreStyles.title}>−</Text>} />
        </>
      )}
      {paper && <GlassButton label={t('btnPrintA4')} onPress={print} />}
      <ScoreButton label={toolsLabel} tone="goldSoft" style={styles.toolsButton} onPress={() => setToolsOpen(true)} />
    </View>
  );
  const phraseBar = practice && (
    <PhraseBar notes={sorted} phrases={phrases} bpm={project.bpm} custom={!!project.phraseCuts} maxCardHeight={viewport.height * 0.35} />
  );
  const playButton = <PlayButton small playing={playing} canPlay={canPlay} onToggle={togglePlayback} />;
  const sheetSize = (
    <ScoreButton label={t(sheetExpanded ? 'scoreLessOptions' : 'scoreMoreOptions')} tone="goldSoft" expanded={sheetExpanded}
      onPress={() => setSheetExpanded((open) => !open)} />
  );
  const body = (
    <View style={styles.body}>
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, mobile && styles.mobileContent]} keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.workspace} onLayout={onWidth(setWidth)}>
          {/* a low screen keeps its height for the score: the bar scrolls away with the page */}
          {viewport.isShort && mobileToolbar}
          {!mobile && (
            <View style={[scoreStyles.card, scoreStyles.row, styles.header]}>
              <GlassSegmented label={t('navScore')} value={ui.scoreMode} style={styles.segment}
                options={modeOptions}
                onChange={(scoreMode) => patchV13Ui({ scoreMode })} />
              <View style={scoreStyles.row}>
                {canEdit && undoRedo}
                <ScoreButton label={toolsLabel} tone="goldSoft" onPress={() => setToolsOpen(true)} />
                <GlassButton label={t('btnPrintA4')} onPress={print} />
              </View>
            </View>
          )}

          {!mobile && canEdit && (
            <View style={[scoreStyles.card, scoreStyles.row, styles.toolbar]}>
              {noteTools}
              {fingering}
              <GlassButton label={t('scoreDelLast')} variant="ghost" disabled={!lastItem} onPress={removeLast} />
              {more}
            </View>
          )}

          {(practice || unsureButton) && (
            <View style={[scoreStyles.row, styles.hint]}>
              <Text style={[scoreStyles.muted, { flex: 1 }]}>
                {practice ? t('scorePracticeHint') : selected ? '' : t('scorePickNote')}
              </Text>
              {unsureButton}
            </View>
          )}

          {!paper && !hasAudio && <MissingAudio project={project} />}
          {!!status && !toolsOpen && <Text accessibilityLiveRegion="polite" style={scoreStyles.muted}>{status}</Text>}
          {sideways && phraseBar}
          {viewBar}
          <ScoreDocument
            project={project} sheet={sheet} entries={entries} paper={paper} compact={compact} startWidth={width}
            zoom={sheetZoom} selectedId={selectedId} selectedIndex={selectedNoteIndex}
            sections={sheetSections} displayMode={ui.tabDisplayMode}
            onMetadataChange={setMetadata} noteBeats={duration} onAdd={canEdit ? addStaffNote : undefined} onFirstNote={addOpenNote}
            onSelect={selectEntry} onRemove={removeItem}
            onPressBar={practice ? pressBar : undefined} loopBars={practice ? loopRange : null}
          />
          {canEdit && (
            <ScoreInputs guitar={guitar} tuning={tuning.id} strings={strings} scaleLock={scaleFor(ui.scaleLock, guitar)} doMidi={sheet.doMidi}
              input={ui.scoreInput ?? 'neck'} onInput={(scoreInput) => patchV13Ui({ scoreInput })}
              onTune={setTuning} onScale={(scaleLock) => patchV13Ui({ scaleLock })} onNote={addNote} onChord={addChord} />
          )}
        </View>
      </ScrollView>
      {editing && sidePanel && (
        <View testID="edit-panel" style={styles.sidePanel}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sidePanelContent}>
            <ScoreEditorPanel {...editorProps} onClose={selected ? () => setSelectedId(null) : undefined} />
          </ScrollView>
        </View>
      )}
    </View>
  );
  return (
    <View style={styles.screen}>
      {!viewport.isShort && mobileToolbar}
      {practice && project.videoHidden && !!project.refVideo && (
        <View style={styles.videoTop}>
          <VideoDock refVideo={project.refVideo} hidden />
        </View>
      )}
      {/* The play bar sits below the score but comes first here: a keyboard reaches it before the notes, each a stop of its own. */}
      <View style={styles.main}>
        {!paper && (
          <View testID="score-footer" style={[styles.footer, sideways && styles.footerLow]}>
            {sheetEditor && sideways && !sheetExpanded ? (
              <View style={styles.sheetRow}>
                {playButton}
                <View style={{ flex: 1 }}><ScoreEditorPanel {...editorProps} variant="row" onClose={() => setSelectedId(null)} /></View>
                {sheetSize}
              </View>
            ) : sheetEditor ? (
              <View style={styles.sheet}>
                <View style={scoreStyles.row}>
                  {playButton}
                  <Pressable accessibilityRole="button" aria-expanded={sheetExpanded}
                    accessibilityLabel={t(sheetExpanded ? 'scoreSheetCollapse' : 'scoreSheetExpand')}
                    onPress={() => setSheetExpanded((open) => !open)} style={[styles.grip, { flex: 1 }]}>
                    <View style={styles.gripBar} />
                  </Pressable>
                  {sheetSize}
                </View>
                {sheetExpanded ? (
                  <FadeIn>
                    <ScrollView style={{ maxHeight: viewport.height * (sideways ? 0.35 : 0.55) }} keyboardShouldPersistTaps="handled">
                      <ScoreEditorPanel {...editorProps} onClose={() => setSelectedId(null)} />
                    </ScrollView>
                  </FadeIn>
                ) : (
                  <ScoreEditorPanel {...editorProps} variant="compact" onClose={() => setSelectedId(null)} />
                )}
              </View>
            ) : (
              <>
                {!sideways && phraseBar}
                <ScoreTransport bpm={project.bpm} durationSec={durationSec} playing={playing} canPlay={canPlay}
                  onToggle={togglePlayback} practice={practice} guitar={guitar} compact={mobile} oneRow={sideways} wave={wave}
                  onSeek={(sec) => revealTime(sec, project.bpm)} />
              </>
            )}
          </View>
        )}
        <View style={styles.page}>
          {videoSplit ? (
            <PracticeSplit vertical={!sidePanel && !sideways} video={(height) => <VideoDock refVideo={project.refVideo} hidden={false} height={height} />}>
              {body}
            </PracticeSplit>
          ) : body}
          <FollowPlayhead bpm={project.bpm} enabled={!paper} />
        </View>
      </View>
      <ScoreShortcutsModal visible={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {deletedSnapshot && deletedSnapshot === undoTop && (
        <View role="status" pointerEvents="box-none" style={styles.toastPosition}>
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
            {mobile && canEdit && (
              <>
                <Text accessibilityRole="header" style={scoreStyles.title}>{t('scoreToolsNotes', 'โน้ต')}</Text>
                <View style={scoreStyles.row}>
                  {noteTools}
                  <GlassButton label={t('scoreDelLast')} variant="ghost" disabled={!lastItem} onPress={removeLast} />
                </View>
              </>
            )}
            {mobile && (
              <>
                <Text accessibilityRole="header" style={scoreStyles.title}>{t('scoreToolsView', 'มุมมอง')}</Text>
                <View style={scoreStyles.row}>
                  <ScoreSelect label={t('navScore')} value={ui.scoreMode} options={modeOptions.map(({ key, label }) => [key, label] as const)}
                    onChange={(scoreMode) => patchV13Ui({ scoreMode })} />
                  <GlassButton label={t('btnPrintA4')} onPress={() => { setToolsOpen(false); print(); }} />
                </View>
              </>
            )}
            {canEdit && (
              <>
                <Text accessibilityRole="header" style={scoreStyles.title}>Smart Fingering</Text>
                <View style={scoreStyles.row}>
                  {mobile && fingering}
                  <ScoreSelect label={t('scoreFingerPosition')} value={preference}
                    options={fingerOptions.map(({ key, label }) => [key, label] as const)} onChange={setPreference} />
                </View>
              </>
            )}
            {mobile && !paper && zoomControl}
            <Text accessibilityRole="header" style={scoreStyles.title}>{t('scoreToolsPlayback', 'การเล่น')}</Text>
            <View style={scoreStyles.row}><ScorePlaybackSettings guitar={guitar} mobile /></View>
            {mobile && canEdit && more}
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

type ScoreDocumentProps = Omit<React.ComponentProps<typeof ScorePaper>, 'activeId' | 'doMidi' | 'children'> & {
  sheet: ReturnType<typeof compositionItemsToSheet>;
  selectedIndex: number | null;
  displayMode: 'tab_only' | 'tab_thai';
  onPressBar?: (barIndex: number) => void;
  loopBars?: [number, number] | null;
};

/** Own subscriber so the 60 fps playhead does not re-render the whole workspace. */
function FollowPlayhead({ bpm, enabled }: { bpm: number; enabled: boolean }) {
  const { t } = useI18n();
  const playing = useV13Store((s) => s.transport.playing);
  const sec = useV13Store((s) => s.transport.currentTimeSec);
  const { paused, resume } = useFollowPlayhead(enabled && playing, sec, bpm);
  if (!paused) return null;
  return (
    <View style={styles.followPosition} pointerEvents="box-none">
      <ScoreButton label={t('scoreFollowResume')} tone="goldSoft" onPress={resume} />
    </View>
  );
}

function ScoreDocument({ sheet, selectedIndex, displayMode, onPressBar, loopBars, ...props }: ScoreDocumentProps) {
  const { t } = useI18n();
  const { paper, project, entries, sections, onSelect } = props;
  // Only the sounding note and its bar, not the time itself: the page redraws when they change, not on every tick.
  const marksNotes = !paper && sections.some((id) => id === 'staff' || id === 'thai-bars' || id === 'stamps');
  const activeId = useV13Store(({ transport: { playing, currentTimeSec, offsetMs } }) => {
    const playhead = currentTimeSec * 1000 + offsetMs;
    return !marksNotes || !playing ? undefined : entries.findLast(({ item, startMs, endMs }) =>
      item.type !== 'chord' && startMs <= playhead && endMs > playhead)?.item.id;
  });
  // The bar under the playhead stays marked while paused too, so the reader always sees where ▶ starts.
  const activeBar = useV13Store(({ transport: { playing, currentTimeSec, offsetMs } }) => (marksNotes && (playing || currentTimeSec > 0)
    ? Math.floor(Math.max(0, currentTimeSec * 1000 + offsetMs) / (240000 / (project.bpm > 0 ? project.bpm : 108))) : -1));
  const latest = useRef(entries);
  useEffect(() => { latest.current = entries; }, [entries]);
  // Stable across edits, or every line would redraw with it.
  const selectNote = useCallback((index: number | null) => {
    const entry = index === null ? undefined : latest.current.find(({ note }) => note?.index === index);
    if (entry) onSelect(entry);
  }, [onSelect]);
  const openMidi = useMemo(() => Object.values(resolveTuning(project.instrument, project.tuning, project.capo).open),
    [project.instrument, project.tuning, project.capo]);
  const tabNumber = sections.indexOf('engraving') + 1;
  const thaiNumber = sections.indexOf('thai-table') + 1;
  return (
    <ScorePaper {...props} doMidi={sheet.doMidi} activeId={activeId} activeBar={activeBar} loopBars={loopBars} onPressBar={paper ? undefined : onPressBar}>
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
          <TabEngraving sheet={sheet} paper={paper} items={project.compositionItems} openMidi={openMidi} displayMode={displayMode}
            selectedNoteIndex={paper ? null : selectedIndex}
            onSelectNote={paper ? undefined : selectNote} onPressBar={paper ? undefined : onPressBar} loopBars={loopBars} />
        </ScoreSection>
      )}
      {thaiNumber > 0 && (
        <ScoreSection id="thai-table" number={thaiNumber} label={t('thaiTable')} paper={paper}>
          <Thai8RoomTable sheet={sheet} paper={paper}
            selectedNoteIndex={paper ? null : selectedIndex} onPressCell={paper ? undefined : selectNote} />
        </ScoreSection>
      )}
    </ScorePaper>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: T.bg },
  content: { paddingTop: 12, paddingBottom: 54, paddingHorizontal: 18 },
  mobileContent: { paddingTop: 8, paddingHorizontal: 10 },
  mobileToolbar: {
    ...scoreStyles.row, flexWrap: 'wrap', justifyContent: 'space-between', gap: 4, paddingHorizontal: 8, paddingVertical: 4,
    backgroundColor: T.bg, borderBottomWidth: 1, borderBottomColor: T.border,
  },
  touch: { width: 44, height: 44 },
  toolsButton: { paddingHorizontal: 7, flexShrink: 1 },
  toastPosition: { marginHorizontal: 10, alignItems: 'center' },
  followPosition: { position: 'absolute', left: 0, right: 0, bottom: 12, alignItems: 'center' },
  toast: {
    backgroundColor: T.glassModal, borderWidth: 1, borderColor: T.borderStrong, borderRadius: 14,
    gap: 12, paddingVertical: 6, paddingHorizontal: 10,
  },
  workspace: { width: '100%', gap: 12 },
  viewBar: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  header: { justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 11 },
  segment: { flexWrap: 'wrap', maxWidth: '100%' },
  toolbar: { padding: 10, borderRadius: 14 },
  main: { flex: 1, flexDirection: 'column-reverse' },
  page: { flex: 1, minHeight: 0 },
  body: { flex: 1, flexDirection: 'row' },
  mobileSegment: { flexBasis: '100%', flexWrap: 'wrap' },
  sidePanel: {
    width: 380, marginVertical: 12, marginRight: 12, borderRadius: 16, borderWidth: 1,
    borderColor: T.border, backgroundColor: T.glassModal,
  },
  sidePanelContent: { padding: 12 },
  videoTop: { paddingHorizontal: 12, paddingTop: 8 },
  footer: {
    borderTopWidth: 1, borderTopColor: T.border, backgroundColor: T.bg,
    paddingHorizontal: 10, paddingVertical: 8,
  },
  footerLow: { paddingVertical: 4 },
  sheet: { gap: 4 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grip: { height: 28, alignItems: 'center', justifyContent: 'center' },
  gripBar: { width: 40, height: 4, borderRadius: 2, backgroundColor: T.borderStrong },
  hint: {
    ...scoreStyles.row, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8,
    borderWidth: 1, borderColor: T.border, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.04)',
  },
});
