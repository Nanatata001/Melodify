/**
 * Score workspace for one section: ดู / ฝึก / แก้ (docs/ux-redesign DESIGN-DIRECTION §6.4–6.6).
 * Params: id (section), mode ('view' | 'practice' | 'edit'), guest ('1' = read-only shared link).
 */
import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Keyboard, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { NoteEditor, type ReviewStatus } from '@/components/score/note-editor';
import { ScoreSheet, type SheetMode } from '@/components/score/sheet';
import { ShortcutsModal } from '@/components/score/shortcuts-modal';
import { ThaiGrid } from '@/components/score/thai-grid';
import { Transport, type Listen } from '@/components/score/transport';
import { Button, IconButton } from '@/components/ui/button';
import { showAlert } from '@/components/ui/dialog';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Card, Notice, Row, Segmented, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import { demoOriginal, notesRender } from '@/lib/demo-audio';
import { isDialogOpen } from '@/lib/dialog-queue';
import { makeNote, useEditHistory } from '@/lib/edit';
import { useLatencyMs } from '@/lib/latency';
import { INSTR, fretLabel, fretOf, needsCheck, sylOf, type Note } from '@/lib/music';
import { confirmOk, setGuitarPosition, setString, shiftBeats, shiftMs, shiftSemitones, stringCount, toggleTag, toggleTremolo } from '@/lib/note-edit';
import { useSectionPlayer, type Loop } from '@/lib/player';
import { PRINT_LAYOUTS, printScore, type PrintLayout } from '@/lib/print-a4';
import { beatToMs, buildTimeMap, msPerBeat, noteStartMs } from '@/lib/time-map';
import { samples } from '@/state/mock';
import { getCachedCommunityProject } from '@/state/community-cache';
import { attachAudio, getState, setPractice, setState, updateSection, useStore, type Practice, type Project, type Section, useSectionContext } from '@/state/store';
import { MAX_W_WORK, SCORE_MIN_HEIGHT_RATIO, SIDE_PANEL_W } from '@/theme/layout';
import { R, S, shadowsFor, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles, type Colors } from '@/theme/use-theme';

type Mode = SheetMode;
const MODES: Mode[] = ['view', 'practice', 'edit'];

const announce = (msg: string) => AccessibilityInfo.announceForAccessibility(msg);
const barsText = (l: Loop) => {
  const a = Math.floor(l.a / 4) + 1;
  const b = Math.max(a, Math.ceil(l.b / 4));
  return a === b ? `ห้อง ${a}` : `ห้อง ${a} ถึง ${b}`;
};

const WAVEFORM_BINS = 72;
/** follow-scroll stops when the page moved this far from where the animation last put it */
const USER_SCROLL_EPS_PX = 2;
/** after the user scrolls, follow-scroll waits this long before moving the page again */
const USER_SCROLL_PAUSE_MS = 3500;

type DecodedAudio = { uri: string; ch: Float32Array; sr: number };

/** Peak level per bin of the decoded recording over [startSec, startSec + durSec], or null when silent. */
function waveformBins(audio: DecodedAudio, startSecRaw: number, durationMs: number): number[] | null {
  const { ch, sr } = audio;
  const startSec = Math.max(0, startSecRaw);
  const durSec = Math.max(0.1, durationMs / 1000);
  const startSample = Math.min(ch.length, Math.floor(startSec * sr));
  const endSample = Math.min(ch.length, Math.max(startSample + 1, Math.floor((startSec + durSec) * sr)));
  const sliceLen = endSample - startSample;
  if (sliceLen <= 0) return null;

  const raw = new Array<number>(WAVEFORM_BINS).fill(0);
  let maxPeak = 0;
  for (let i = 0; i < WAVEFORM_BINS; i++) {
    const s0 = startSample + Math.floor((i * sliceLen) / WAVEFORM_BINS);
    const s1 = startSample + Math.max(s0 - startSample + 1, Math.floor(((i + 1) * sliceLen) / WAVEFORM_BINS));
    const step = Math.max(1, Math.floor((s1 - s0) / 256));
    let peak = 0;
    for (let j = s0; j < s1 && j < endSample; j += step) {
      const amp = Math.abs(ch[j]);
      if (amp > peak) peak = amp;
    }
    raw[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }
  if (maxPeak < 1e-4) return null;
  return raw.map((p) => {
    const v = p / maxPeak;
    return v < 0.08 ? 0.06 : Math.min(1, v);
  });
}

export default function SectionRoute() {
  const params = useLocalSearchParams<{ id: string; mode?: string; guest?: string; sample?: string; community?: string }>();
  const id = String(params.id ?? '');
  const sample = params.sample === '1';
  const communityId = String(params.community ?? '');
  const cachedCommunity = communityId ? getCachedCommunityProject(communityId) : undefined;
  const section = useStore((s) => sample ? samples.sections[id] : cachedCommunity?.sections[id] ?? s.sections[id]);
  const project = useStore((s) => (section ? (sample ? samples.projects : cachedCommunity?.project ? { [cachedCommunity.project.id]: cachedCommunity.project } : s.projects)[section.projectId] : undefined));
  useSectionContext(section, project?.instrument);
  const guest = sample || params.guest === '1' || !!communityId;
  const mode = MODES.includes(params.mode as Mode) ? (params.mode as Mode) : 'view';

  if (!section || !project || (sample && section.state === 'none')) return <NotFound />;
  // key: a different section gets fresh edit history, player and loop state
  return <Workspace key={section.id} section={section} project={project} guest={guest} sample={sample} communityId={communityId || undefined} initialMode={mode} />;
}

function NotFound() {
  const styles = useThemedStyles(makeStyles);
  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <TopBar title="ไม่พบท่อนนี้" />
      <Stack gap={S.lg} style={styles.center}>
        <Mascot size={96} mood="oops" />
        <T v="h2" center>ไม่พบท่อนนี้</T>
        <T muted center>ท่อนนี้อาจถูกลบไปแล้ว หรือลิงก์ไม่ถูกต้อง</T>
        <Button label="กลับ" icon="left" kind="soft" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </Stack>
    </SafeAreaView>
  );
}

function Workspace({ section, project, guest, sample, communityId, initialMode }: { section: Section; project: Project; guest: boolean; sample: boolean; communityId?: string; initialMode: Mode }) {
  const id = section.id;
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { height, isCompact, isExpanded } = useLayout();
  const tips = useStore((s) => s.tips);
  const [expandedSelId, setExpandedSelId] = useState<number | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [kbHeight, setKbHeight] = useState(0);
  const [scoreView, setScoreView] = useState<'tab' | 'thai'>('tab');
  const [printOpen, setPrintOpen] = useState(false);
  const [printLayout, setPrintLayout] = useState<PrintLayout>('tab');
  const [printing, setPrinting] = useState(false);

  const composed = !!section.composed;
  const untranscribed = section.state === 'none' && !composed;
  // Built-in demo sections (no real recording) may play a stand-in rendered from the notes. A section
  // made from the user's own audio only ever plays that audio as "ต้นฉบับ"; if it is gone, say so.
  const isDemo = !!section.demo || /^s\d$/.test(section.id);
  const hasOrig = !sample && !composed && section.state !== 'exp' && section.state !== 'none' && (!!section.audioUri || isDemo);
  const audioMissing = !composed && !isDemo && !section.audioUri && section.state !== 'exp' && section.state !== 'none';

  const [mode, setModeState] = useState<Mode>(composed && !guest ? 'edit' : guest && initialMode === 'edit' ? 'view' : initialMode);
  const [selId, setSelId] = useState<number | null>(null);
  const [pickPracticeRange, setPickPracticeRange] = useState(false);
  const [rangeAnchor, setRangeAnchor] = useState<Note | null>(null);
  const [listen, setListen] = useState<Listen>(hasOrig ? 'orig' : 'notes');
  // Pick the same recording again when it was lost (e.g. chosen before audio was kept on reload).
  const reattachAudio = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'video/*'], copyToCacheDirectory: true, multiple: false });
    if (res.canceled || !res.assets?.length) return;
    const a = res.assets[0];
    await attachAudio(id, a.uri, a.name);
    setListen('orig');
    announce('ใส่ไฟล์เสียงต้นฉบับแล้ว');
  };
  const [practice, setPracticeLocal] = useState<Practice>(section.practice);

  // ---------------------------------------------------------- notes + edit history
  const commit = useCallback((notes: Note[]) => {
    // useEditHistory calls this from a state updater; defer the store write out of render
    queueMicrotask(() => {
      const cur = getState().sections[id];
      if (!cur) return;
      updateSection(id, { notes, state: cur.state === 'exp' ? 'exp' : 'edit' });
    });
  }, [id]);
  const hist = useEditHistory(section.notes, commit);
  const notes = hist.notes;
  const lastNoteEnd = notes.reduce((m, n) => Math.max(m, n.beat + n.dur), 0);
  const bars = Math.max(1, section.bars, Math.ceil(lastNoteEnd / 4 - 1e-6));
  const totalBeats = bars * 4;
  const bpm = section.bpm;
  const flagged = useMemo(() => notes.filter(needsCheck), [notes]);
  const selected = selId != null ? notes.find((n) => n.id === selId) : undefined;

  useEffect(() => {
    if (hist.lastLabel) announce(hist.lastLabel);
  }, [hist.lastLabel, hist.notes]);

  // ---------------------------------------------------------- audio
  const useOrig = hasOrig && listen === 'orig';
  const { audioUri, audioStart, origNotes } = section;
  const resolveSource = useCallback(() => {
    if (useOrig) {
      if (audioUri) return Promise.resolve({ uri: audioUri, start: audioStart });
      return demoOriginal(id, origNotes, bpm, totalBeats, project.instrument);
    }
    return notesRender(id, notes, bpm, totalBeats);
  }, [useOrig, audioUri, audioStart, origNotes, id, notes, bpm, totalBeats, project.instrument]);

  const loop = practice.loop;
  // real time ↔ sheet beats; old notes without startMs fall back to the tempo
  const beatTimesMs = section.beatTimesMs;
  const timeMap = useMemo(() => buildTimeMap(notes, bpm, totalBeats, beatTimesMs), [notes, bpm, totalBeats, beatTimesMs]);
  const noteWaveform = useMemo(() => {
    const bins = new Array<number>(WAVEFORM_BINS).fill(0.06);
    const span = Math.max(1, totalBeats);
    for (const n of notes) {
      const startIdx = Math.max(0, Math.min(WAVEFORM_BINS - 1, Math.floor((n.beat / span) * WAVEFORM_BINS)));
      const endBeat = n.beat + Math.max(0.125, n.dur);
      const endIdx = Math.max(startIdx, Math.min(WAVEFORM_BINS - 1, Math.ceil((endBeat / span) * WAVEFORM_BINS) - 1));
      bins[startIdx] = Math.max(bins[startIdx], 0.95);
      for (let i = startIdx + 1; i <= endIdx; i++) {
        const t = endIdx > startIdx ? (i - startIdx) / (endIdx - startIdx) : 0;
        const level = 0.62 - t * 0.14;
        bins[i] = Math.max(bins[i], level);
      }
    }
    return bins;
  }, [notes, totalBeats]);
  // Decode the recording once per file (web only); editing notes only changes the window we bin.
  const decodeUri = Platform.OS === 'web' && audioUri ? audioUri : '';
  const [decodedAudio, setDecodedAudio] = useState<DecodedAudio | null>(null);
  const audioWaveform = useMemo(
    () => (decodeUri && decodedAudio?.uri === decodeUri ? waveformBins(decodedAudio, audioStart ?? 0, timeMap.durationMs) : null),
    [decodeUri, decodedAudio, audioStart, timeMap.durationMs],
  );
  useEffect(() => {
    if (!decodeUri) return;
    const g = globalThis as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = g.AudioContext ?? g.webkitAudioContext;
    if (!AudioCtx || typeof fetch !== 'function') return;

    let cancelled = false;
    const ac = new AbortController();
    let ctx: AudioContext | null = null;

    (async () => {
      try {
        const res = await fetch(decodeUri, { signal: ac.signal });
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(buf);
        if (!cancelled) setDecodedAudio({ uri: decodeUri, ch: decoded.getChannelData(0), sr: decoded.sampleRate });
      } catch {
        // Seamlessly fall back to noteWaveform
      } finally {
        ctx?.close().catch(() => {});
      }
    })();

    return () => {
      cancelled = true;
      ac.abort();
      ctx?.close().catch(() => {});
    };
  }, [decodeUri]);
  const latencyMs = useLatencyMs();
  const player = useSectionPlayer({ timeMap, speed: practice.speed, loop, latencyMs, resolveSource });
  const { head, seek, seekMs, previewMidi, resetLoops } = player;

  useEffect(() => {
    if (player.error) announce(player.error);
  }, [player.error]);

  // ---------------------------------------------------------- practice settings (persist per section)
  const savePractice = useCallback((patch: Partial<Practice>) => {
    setPracticeLocal((p) => ({ ...p, ...patch }));
    if (!guest) setPractice(id, patch);
  }, [guest, id]);
  const setSpeed = (v: number) => {
    savePractice({ speed: v });
    announce(`ความเร็ว ${v === 1 ? 'ปกติ' : `${v} เท่า`} คีย์เดิม`);
  };
  const setLoop = useCallback((l: Loop, say?: string) => {
    savePractice({ loop: l });
    resetLoops();
    if (say) announce(say);
  }, [resetLoops, savePractice]);
  const toggleLoop = () => {
    const next = { ...loop, on: !loop.on };
    setLoop(next, next.on ? `วน${barsText(next)}` : 'ปิดการวน');
  };
  const changeLoop = useCallback((a: number, b: number) => {
    const next = { on: true, a, b };
    setLoop(next, `วน${barsText(next)}`);
    if (!player.playing) seek(a);
  }, [player.playing, seek, setLoop]);
  const moveRange = (dir: -1 | 1) => {
    const len = Math.max(0.5, loop.b - loop.a);
    let a = loop.a + dir * len;
    if (dir > 0 && a >= totalBeats - 1e-6) {
      announce('สุดท่อนแล้ว กด ท่อนถัดไป เพื่อฝึกต่อ');
      return;
    }
    a = Math.max(0, a);
    const next = { on: true, a, b: Math.min(totalBeats, a + len) };
    setLoop(next, `วน${barsText(next)}`);
    seek(a);
  };
  const barLoop = (b: number) => {
    const a = b * 4;
    const e = a + 4;
    let next: Loop;
    if (loop.on && loop.a === a && loop.b === e) next = { ...loop, on: false };
    else if (loop.on && a === loop.b) next = { on: true, a: loop.a, b: e };
    else if (loop.on && e === loop.a) next = { on: true, a, b: loop.b };
    else next = { on: true, a, b: e };
    setLoop(next, next.on ? `วน${barsText(next)}` : 'ปิดการวน');
    if (next.on && !player.playing) seek(next.a);
  };

  // ---------------------------------------------------------- sections
  const sectionIds = sample ? project.sectionIds.filter((sid) => samples.sections[sid]?.state !== 'none') : project.sectionIds;
  const idx = sectionIds.indexOf(id);
  const prevId = idx > 0 ? sectionIds[idx - 1] : null;
  const nextId = idx >= 0 && idx < sectionIds.length - 1 ? sectionIds[idx + 1] : null;
  const goSection = (sid: string) => {
    player.pause();
    router.replace({ pathname: '/section/[id]', params: { id: sid, mode, ...(sample ? { sample: '1' } : communityId ? { guest: '1', community: communityId } : guest ? { guest: '1' } : {}) } });
  };

  const setMode = (m: Mode) => {
    setModeState(m);
    setPickPracticeRange(false);
    setRangeAnchor(null);
    if (m !== 'edit') setSelId(null);
    router.setParams({ mode: m });
  };

  // ---------------------------------------------------------- follow the playing note
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const geo = useRef({
    colY: 0,
    groupY: 0,
    sheetY: 0,
    scrollY: 0,
    viewH: 0,
    bars: new Map<number, { y: number; h: number }>(),
    reduce: false,
    autoUntil: 0,
    userPauseUntil: 0,
    animRaf: null as number | null,
    animTarget: null as number | null,
  });
  const cancelScrollAnim = useCallback(() => {
    const g = geo.current;
    if (g.animRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(g.animRaf);
    }
    g.animRaf = null;
    g.animTarget = null;
  }, []);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((r) => {
      geo.current.reduce = r;
    }).catch(() => {});
    return cancelScrollAnim;
  }, [cancelScrollAnim]);
  const onBarLayout = useCallback((bar: number, y: number, h: number) => {
    geo.current.bars.set(bar, { y, h });
  }, []);
  // TAB sheet and Thai table lay bars out differently: drop the old positions when the view changes
  useEffect(() => {
    geo.current.bars.clear();
  }, [scoreView]);
  const scrollToBeat = useCallback((beat: number, force = false) => {
    const g = geo.current;
    if (!force && Date.now() < g.userPauseUntil) return;
    const barIdx = Math.floor(beat / 4);
    let top = 0;
    let boxH = 0;
    let viewH = g.viewH;
    let curScrollY = g.scrollY;
    let measured = false;
    let scrollNode: HTMLElement | null = null;

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const barEl = document.getElementById(`score-bar-${barIdx}`);
      scrollNode = (scrollRef.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.() ?? null;
      if (barEl && scrollNode) {
        const sr = scrollNode.getBoundingClientRect();
        const br = barEl.getBoundingClientRect();
        if (sr.height > 0 && br.height > 0) {
          top = br.top - sr.top + scrollNode.scrollTop;
          boxH = br.height;
          viewH = sr.height;
          curScrollY = scrollNode.scrollTop;
          measured = true;
        }
      }
    }

    if (!measured) {
      const box = g.bars.get(barIdx);
      if (!box || !viewH) return;
      top = g.colY + g.groupY + g.sheetY + box.y;
      boxH = box.h;
    }

    const bottom = top + boxH;
    const pad = Math.min(56, Math.round(viewH * 0.14));
    const inView = top >= curScrollY + pad && bottom <= curScrollY + viewH - pad;
    if (force || !inView) {
      const maxScroll = scrollNode ? Math.max(0, scrollNode.scrollHeight - scrollNode.clientHeight) : Number.POSITIVE_INFINITY;
      const targetY = Math.min(maxScroll, Math.max(0, Math.round(top - Math.max(24, (viewH - boxH) * 0.42))));
      if (Math.abs(targetY - curScrollY) < 4) return;

      if (Platform.OS === 'web' && scrollNode && !g.reduce && typeof requestAnimationFrame === 'function') {
        if (g.animRaf !== null && g.animTarget !== null && Math.abs(targetY - g.animTarget) < 4) return;
        cancelScrollAnim();
        const startY = scrollNode.scrollTop;
        const delta = targetY - startY;
        const duration = Math.min(900, Math.max(480, Math.round(Math.abs(delta) * 1.5)));
        const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const node = scrollNode;
        g.animTarget = targetY;
        let lastWritten = startY;

        const step = (now: number) => {
          // The user scrolled (wheel, scrollbar, keys) since our last frame: stop following and let
          // the normal user-scroll pause apply instead of overwriting their position every frame.
          if (Math.abs(node.scrollTop - lastWritten) > USER_SCROLL_EPS_PX) {
            g.animRaf = null;
            g.animTarget = null;
            g.autoUntil = 0;
            g.userPauseUntil = Date.now() + USER_SCROLL_PAUSE_MS;
            return;
          }
          const t = Math.min(1, (now - startTime) / duration);
          const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          const nextY = startY + delta * eased;
          g.autoUntil = Date.now() + 200;
          g.scrollY = nextY;
          node.scrollTop = nextY;
          // the browser may round/clamp the value; compare against what it actually stored
          lastWritten = node.scrollTop;
          if (t < 1) {
            g.animRaf = requestAnimationFrame(step);
          } else {
            g.animRaf = null;
            g.animTarget = null;
          }
        };
        g.autoUntil = Date.now() + 200;
        g.animRaf = requestAnimationFrame(step);
        return;
      }

      cancelScrollAnim();
      g.autoUntil = Date.now() + 700;
      g.scrollY = targetY;
      scrollRef.current?.scrollTo({ y: targetY, animated: !g.reduce });
    }
  }, [cancelScrollAnim]);
  useEffect(() => {
    let last = -1;
    return head.subscribe(() => {
      const s = head.get();
      if (!s.playing || s.noteId === last) return;
      last = s.noteId;
      if (s.noteId >= 0) scrollToBeat(s.beat);
    });
  }, [head, scrollToBeat]);

  // ---------------------------------------------------------- note actions
  const onNotePress = useCallback((n: Note) => {
    if (mode === 'practice' && pickPracticeRange) {
      if (!rangeAnchor) {
        setRangeAnchor(n);
        setSelId(n.id);
        announce('เลือกโน้ตเริ่มต้นแล้ว แตะโน้ตปลายช่วง');
        return;
      }
      let a = Math.min(rangeAnchor.beat, n.beat);
      let b = Math.max(rangeAnchor.beat + rangeAnchor.dur, n.beat + n.dur);
      a = Math.max(0, Math.min(a, totalBeats - 0.5));
      b = Math.min(totalBeats, Math.max(a + 0.5, b));
      setRangeAnchor(null);
      setPickPracticeRange(false);
      setSelId(n.id);
      changeLoop(a, b);
      return;
    }
    if (mode === 'edit' && !guest) {
      setSelId((cur) => (cur === n.id ? null : n.id));
      // tapping a note always moves the playhead there; playback keeps going if it was playing
      seekMs(noteStartMs(n, bpm));
      return;
    }
    seekMs(noteStartMs(n, bpm));
    if (!player.playing) previewMidi(n.midi);
  }, [mode, pickPracticeRange, rangeAnchor, totalBeats, changeLoop, guest, player.playing, seekMs, previewMidi, bpm]);

  /** Add a note at `beat`; `atMs` = its real start (the playhead time), else the time of that beat. */
  const addAt = useCallback((beat: number, atMs?: number) => {
    const before = [...notes].reverse().find((n) => n.beat < beat);
    const note = makeNote(beat, before?.midi ?? 69, 1, { startMs: atMs ?? beatToMs(timeMap, beat), msPerBeat: msPerBeat(bpm) });
    hist.apply((ns) => [...ns, note], `เพิ่มโน้ต ${project.instrument === 'guitar' ? `สาย ${note.s} ช่อง ${fretLabel(note.midi, note.s)}` : sylOf(note.midi)}`);
    setSelId(note.id);
  }, [notes, hist, timeMap, bpm, project.instrument]);

  const addAtHead = () => {
    const h = head.get();
    addAt(Math.min(totalBeats - 0.5, Math.round(h.beat * 2) / 2), h.ms);
  };

  const nextFlag = useCallback(() => {
    if (!flagged.length) return;
    const from = selected ? selected.beat : head.get().beat - 1e-6;
    const n = flagged.find((x) => x.beat > from + 1e-6) ?? flagged[0];
    setSelId(n.id);
    if (!player.playing) seekMs(noteStartMs(n, bpm));
    geo.current.userPauseUntil = 0;
    scrollToBeat(n.beat, true);
  }, [flagged, selected, head, player.playing, seekMs, bpm, scrollToBeat]);

  const startReview = () => {
    setMode('edit');
    const n = flagged[0];
    if (n) {
      setSelId(n.id);
      seekMs(noteStartMs(n, bpm));
      geo.current.userPauseUntil = 0;
      scrollToBeat(n.beat, true);
    }
  };

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
      setKbHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKbHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (kbHeight > 0 && selected) scrollToBeat(selected.beat);
  }, [kbHeight, selected, scrollToBeat]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (e: KeyboardEvent) => {
      // a themed alert/confirm owns the keyboard (it handles its own Escape)
      if (isDialogOpen()) return;
      const el = typeof document !== 'undefined' ? document.activeElement as HTMLElement | null : null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      const code = e.code;
      const lower = key.toLowerCase();
      const isZ = code === 'KeyZ' || lower === 'z';
      const isY = code === 'KeyY' || lower === 'y';

      const isHelp = key === '?' || (key === '/' && e.shiftKey);
      // While the shortcuts sheet is open only ? and Escape act; nothing edits the score behind it.
      if (shortcutsOpen && !isHelp && key !== 'Escape') return;
      if (isHelp) {
        e.preventDefault();
        if (!e.repeat) setShortcutsOpen((v) => !v);
        return;
      }
      if (key === 'Escape') {
        e.preventDefault();
        if (shortcutsOpen) setShortcutsOpen(false);
        else setSelId(null);
        return;
      }
      if (!guest && mod && !e.altKey && isZ && !e.shiftKey) {
        if (mode === 'edit' || hist.canUndo) {
          e.preventDefault();
          hist.undo();
        }
        return;
      }
      if (!guest && mod && !e.altKey && ((isZ && e.shiftKey) || (e.ctrlKey && isY))) {
        if (mode === 'edit' || hist.canRedo) {
          e.preventDefault();
          hist.redo();
        }
        return;
      }
      if (key === ' ' && !mod && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) player.toggle();
        return;
      }
      if ((code === 'KeyN' || lower === 'n') && !mod && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) nextFlag();
        return;
      }

      if (mode !== 'edit' || guest) return;

      if (!selected || mod || e.altKey) return;

      const strings = stringCount(project.instrument);
      const guitar = project.instrument === 'guitar';

      if (key === 'ArrowUp' || key === 'ArrowDown') {
        e.preventDefault();
        const delta = key === 'ArrowUp' ? 1 : -1;
        const edit = guitar
          ? setGuitarPosition(selected, selected.s, fretOf(selected.midi, selected.s) + delta)
          : shiftSemitones(selected, delta, strings);
        if (edit) {
          hist.apply((ns) => ns.map((n) => (n.id === edit.note.id ? edit.note : n)), edit.label);
          previewMidi(edit.note.midi);
        }
        return;
      }
      if (/^[1-6]$/.test(key)) {
        const s = Number(key);
        if (s <= strings) {
          e.preventDefault();
          if (e.repeat) return;
          const edit = guitar
            ? setGuitarPosition(selected, s, fretOf(selected.midi, selected.s))
            : setString(selected, s, project.instrument);
          if (edit) {
            hist.apply((ns) => ns.map((n) => (n.id === edit.note.id ? edit.note : n)), edit.label);
            if (guitar) previewMidi(edit.note.midi);
          }
        }
        return;
      }
      if (code === 'KeyH' || code === 'KeyP' || lower === 'h' || lower === 'p') {
        e.preventDefault();
        // holding the key must not flip the tag on/off and flood the undo history
        if (e.repeat) return;
        const tag = code === 'KeyH' || lower === 'h' ? 'h' : 'p';
        const edit = toggleTag(selected, tag);
        hist.apply((ns) => ns.map((n) => (n.id === edit.note.id ? edit.note : n)), edit.label);
        return;
      }
      if (code === 'KeyT' || lower === 't') {
        e.preventDefault();
        if (e.repeat) return;
        const edit = toggleTremolo(selected);
        hist.apply((ns) => ns.map((n) => (n.id === edit.note.id ? edit.note : n)), edit.label);
        return;
      }
      if (code === 'BracketLeft' || code === 'BracketRight' || key === '[' || key === ']') {
        e.preventDefault();
        const beats = code === 'BracketLeft' || key === '[' ? -0.5 : 0.5;
        hist.apply(
          (ns) => ns.map((n) => (n.id === selected.id ? shiftBeats(n, beats, bpm, totalBeats, beatTimesMs) : n)),
          beats < 0 ? 'เลื่อนไปก่อน' : 'เลื่อนไปหลัง',
        );
        return;
      }
      if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault();
        if (e.repeat) return;
        hist.apply((ns) => ns.filter((n) => n.id !== selected.id), 'ลบโน้ตแล้ว');
        setSelId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [beatTimesMs, bpm, guest, hist, mode, nextFlag, player, previewMidi, project.instrument, selected, shortcutsOpen, totalBeats]);

  const copyToMine = () => showAlert({
    title: 'ต้องเข้าสู่ระบบก่อน',
    message: 'เข้าสู่ระบบเพื่อคัดลอกโน้ตนี้ไปเก็บและแก้ในโปรเจกต์ของคุณ',
  });

  const chainNotes = useMemo(() => {
    if (selected?.legatoGroupId == null) return undefined;
    const gid = selected.legatoGroupId;
    const group = notes.filter((n) => n.legatoGroupId === gid);
    if (group.length <= 1) return undefined;
    return [...group].sort((a, b) => a.beat - b.beat || (a.startMs ?? 0) - (b.startMs ?? 0) || a.id - b.id);
  }, [notes, selected]);

  const flaggedIndex = selected ? flagged.findIndex((n) => n.id === selected.id) : -1;
  const reviewStatus: ReviewStatus | undefined = flagged.length > 0 ? {
    current: flaggedIndex >= 0 ? flaggedIndex + 1 : 1,
    total: flagged.length,
    onNext: nextFlag,
    onConfirmNext: selected ? () => {
      const confirmed = confirmOk(selected);
      const nextNotes = confirmed
        ? notes.map((n) => (n.id === selected.id ? confirmed.note : n))
        : notes;
      if (confirmed) {
        hist.apply((ns) => ns.map((n) => (n.id === selected.id ? confirmed.note : n)), confirmed.label);
      }
      const remaining = nextNotes.filter(needsCheck);
      if (remaining.length > 0) {
        const next = remaining.find((x) => x.beat > selected.beat + 1e-6) ?? remaining[0];
        setSelId(next.id);
        if (!player.playing) seekMs(noteStartMs(next, bpm));
        scrollToBeat(next.beat);
      } else {
        setSelId(null);
        announce('ตรวจครบทุกจุดแล้ว');
      }
    } : undefined,
  } : undefined;

  const renderEditor = (compact = false) => (mode === 'edit' && selected && !guest ? (
    <NoteEditor
      note={selected}
      instrument={project.instrument}
      bpm={bpm}
      compact={compact}
      reviewStatus={reviewStatus}
      chainNotes={chainNotes}
      onSelectNote={setSelId}
      onChange={(next, label) => hist.apply((ns) => ns.map((n) => (n.id === next.id ? next : n)), label)}
      onNudge={(beats) => hist.apply(
        (ns) => ns.map((n) => (n.id === selected.id ? shiftBeats(n, beats, bpm, totalBeats, beatTimesMs) : n)),
        beats < 0 ? 'เลื่อนไปก่อน' : 'เลื่อนไปหลัง',
      )}
      onNudgeMs={(ms) => hist.apply(
        (ns) => ns.map((n) => (n.id === selected.id ? shiftMs(n, ms, ns, bpm, totalBeats, beatTimesMs) : n)),
        ms < 0 ? `ขยับเร็วขึ้น ${-ms} มิลลิวินาที` : `ขยับช้าลง ${ms} มิลลิวินาที`,
      )}
      onDelete={() => {
        hist.apply((ns) => ns.filter((n) => n.id !== selected.id), 'ลบโน้ตแล้ว');
        setSelId(null);
      }}
      onClose={() => setSelId(null)}
      onPreview={previewMidi}
    />
  ) : null);

  const editor = renderEditor(false);
  const compactEditor = renderEditor(true);

  // ---------------------------------------------------------- header
  const modeOptions = [
    { key: 'view' as const, label: 'ดู', icon: 'eye' as const },
    { key: 'practice' as const, label: 'ฝึก', icon: 'repeat' as const },
    ...(guest ? [] : [{ key: 'edit' as const, label: 'แก้', icon: 'pen' as const }]),
  ];
  const overline = `${project.name} · ท่อน ${idx + 1}/${project.sectionIds.length}`;
  const title = composed && !notes.length ? `${section.name} (เขียนเอง)` : section.name;
  const doPrint = async () => {
    setPrinting(true);
    try {
      await printScore({
        title: `${project.name} · ${section.name}`,
        bpm,
        instrumentName: INSTR[project.instrument].name,
        tuning: project.instrument === 'guitar' && section.capo ? `คาโป้ช่อง ${section.capo}` : undefined,
        notes,
        strings: INSTR[project.instrument].strings,
        totalBeats,
        layout: printLayout,
      });
    } catch {
      showAlert({ title: 'พิมพ์ไม่สำเร็จ', message: 'เปิดหน้าพิมพ์ไม่ได้ ลองอีกครั้ง' });
    } finally {
      setPrinting(false);
    }
  };

  const transport = (
    <Transport
      head={head} playing={player.playing} loading={player.loading} onToggle={() => {
        if (!guest && mode === 'practice' && !player.playing && notes.length && getState().lastSectionId !== id) {
          setState({ lastSectionId: id });
        }
        geo.current.userPauseUntil = 0;
        player.toggle();
      }} onSeek={(b) => {
        geo.current.userPauseUntil = 0;
        seek(b);
        scrollToBeat(b, true);
      }}
      bpm={bpm} durationMs={timeMap.durationMs} bars={bars} totalBeats={totalBeats} waveform={audioWaveform ?? noteWaveform} practice={mode === 'practice'}
      hasOrig={hasOrig} origHint={audioUri ? 'เสียงจากไฟล์ของคุณ' : 'เสียงตัวอย่างจำลองจากโน้ตที่ถอดได้'}
      listen={listen} onListen={(l) => { setListen(l); announce(l === 'orig' ? 'ฟังเสียงต้นฉบับ' : 'ฟังเสียงโน้ต'); }}
      speed={practice.speed} onSpeed={setSpeed}
      loop={loop} loopCount={player.loopCount} onLoopToggle={toggleLoop} onLoopChange={changeLoop} onRange={moveRange}
      onOpenPractice={() => setMode('practice')}
      onNextSection={nextId ? () => goSection(nextId) : undefined}
      saved={!guest}
    />
  );

  if (untranscribed) {
    return (
      <SafeAreaView edges={['top']} style={styles.screen}>
        <TopBar overline={overline} title={section.name} />
        <View style={styles.col}>
          <Card>
            <Notice>ท่อนนี้ยังไม่ได้ถอดเป็นโน้ต เลือกเสียงช่วงนี้แล้วให้ Melodify ถอดให้</Notice>
            {guest ? null : (
              <Button label="ถอดท่อนนี้" icon="music"
                onPress={() => router.push({ pathname: '/new', params: { projectId: project.id } })} />
            )}
          </Card>
        </View>
      </SafeAreaView>
    );
  }

  const sheetExpanded = selId != null && expandedSelId === selId;
  const fullSheetMaxHeight = Math.max(180, Math.floor(height * (1 - SCORE_MIN_HEIGHT_RATIO) - 88 - kbHeight));

  return (
    <SafeAreaView edges={['bottom']} style={styles.screen}>
      <TopBar
        safeTop
        maxWidth={MAX_W_WORK}
        overline={overline}
        onOverlinePress={!guest ? () => router.push(`/project/${project.id}`) : undefined}
        title={title}
        right={
          <Row gap={0}>
            {mode === 'edit' && !guest ? (
              <>
                <IconButton icon="undo" label="เลิกทำ" disabled={!hist.canUndo} onPress={hist.undo} />
                <IconButton icon="redo" label="ทำซ้ำ" disabled={!hist.canRedo} onPress={hist.redo} />
              </>
            ) : null}
            {notes.length ? <IconButton icon="file" label="พิมพ์ / PDF" onPress={() => setPrintOpen((v) => !v)} /> : null}
            {composed ? null : (
              <>
                <IconButton icon="left" label="ท่อนก่อนหน้า" disabled={!prevId} onPress={() => prevId && goSection(prevId)} />
                <IconButton icon="right" label="ท่อนถัดไป" disabled={!nextId} onPress={() => nextId && goSection(nextId)} />
              </>
            )}
          </Row>
        }
      />
      <View style={styles.expandedBody}>
        <ScrollView
          ref={scrollRef}
          testID="score-scroll"
          style={{ flex: 1 }}
          contentContainerStyle={styles.scroll}
          scrollEventThrottle={64}
          onScrollBeginDrag={() => {
            cancelScrollAnim();
            geo.current.userPauseUntil = Date.now() + USER_SCROLL_PAUSE_MS;
          }}
          onScroll={(e) => {
            const nextY = e.nativeEvent.contentOffset.y;
            const prevY = geo.current.scrollY;
            geo.current.scrollY = nextY;
            if (Date.now() > geo.current.autoUntil && Math.abs(nextY - prevY) > 4) {
              cancelScrollAnim();
              geo.current.userPauseUntil = Date.now() + USER_SCROLL_PAUSE_MS;
            }
          }}
          onLayout={(e) => {
            geo.current.viewH = e.nativeEvent.layout.height;
          }}
          keyboardShouldPersistTaps="handled">
          <View
            style={styles.col}
            onLayout={(e) => {
              geo.current.colY = e.nativeEvent.layout.y;
            }}>
            <Row gap={S.sm} wrap style={{ justifyContent: 'space-between' }}>
              <Segmented label="โหมด" value={mode} onChange={setMode} options={modeOptions} />
              {guest && !sample ? <Button label="คัดลอกไปแก้" icon="copy" onPress={copyToMine} /> : null}
            </Row>
            <Row gap={S.xs} wrap>
              <Badge label={INSTR[project.instrument].name} />
              <Badge label={`♩ ${bpm}`} />
              <Badge label={`${notes.length} โน้ต`} />
            </Row>
            <Segmented label="มุมมองโน้ต" value={scoreView} onChange={setScoreView}
              options={[{ key: 'tab' as const, label: 'แท็บ' }, { key: 'thai' as const, label: 'ตารางโน้ตไทย' }]} />
            {printOpen ? (
              <Card style={styles.summary}>
                <Stack gap={S.sm}>
                  <Segmented label="รูปแบบการพิมพ์" value={printLayout} onChange={setPrintLayout}
                    options={PRINT_LAYOUTS.map((l) => ({ key: l.key, label: l.label }))} />
                  <Button label="พิมพ์ / บันทึกเป็น PDF" icon="file" busy={printing} onPress={doPrint}
                    accessibilityLabel="พิมพ์หรือบันทึกโน้ตเป็น PDF ขนาด A4" style={{ alignSelf: 'flex-start' }} />
                </Stack>
              </Card>
            ) : null}

            {section.state === 'exp' ? (
              <Notice tone="warn">เสียงต้นฉบับของท่อนนี้หมดอายุแล้ว ดูและแก้โน้ตได้ตามปกติ ปุ่มเล่นจะใช้เสียงจากโน้ตแทน</Notice>
            ) : null}
            {audioMissing && !guest ? (
              <Notice tone="warn" icon="headphones">
                <Stack gap={S.sm}>
                  <T v="small" color={C.amberInk}>ไฟล์เสียงต้นฉบับของท่อนนี้ไม่อยู่ในเครื่องแล้ว ตอนนี้ปุ่มเล่นใช้เสียงจากโน้ตแทน เลือกไฟล์เดิมอีกครั้งเพื่อฟังเสียงจริง</T>
                  <Button label="เลือกไฟล์เสียงอีกครั้ง" kind="soft" icon="upload" onPress={reattachAudio} style={{ alignSelf: 'flex-start' }} />
                </Stack>
              </Notice>
            ) : null}
            {player.error ? <Notice tone="err">{player.error}</Notice> : null}

            <ModeStrip
              mode={mode} guitar={project.instrument === 'guitar'} guest={guest} tips={tips} flagged={flagged.length} onStartReview={startReview}
              pickRange={pickPracticeRange} hasRangeAnchor={!!rangeAnchor}
              onToggleRange={() => {
                setRangeAnchor(null);
                setPickPracticeRange((active) => !active);
                setSelId(null);
                announce(pickPracticeRange ? 'ยกเลิกการเลือกช่วง' : 'แตะโน้ตเริ่มต้น แล้วแตะโน้ตปลายช่วง');
              }}
              canUndo={hist.canUndo} canRedo={hist.canRedo} onUndo={hist.undo} onRedo={hist.redo}
              onAdd={addAtHead} onNextFlag={nextFlag}
              showShortcuts={Platform.OS === 'web' && !isCompact}
              onOpenShortcuts={() => setShortcutsOpen(true)}
            />

            <View
              style={{ gap: S.md }}
              onLayout={(e) => {
                geo.current.groupY = e.nativeEvent.layout.y;
              }}>
              {composed && !notes.length ? (
                <Notice icon="pen">ยังไม่มีโน้ต แตะ + ในจังหวะว่าง หรือกด “+ โน้ต” เพื่อเริ่มเขียน</Notice>
              ) : null}
              <View onLayout={(e) => {
                geo.current.sheetY = e.nativeEvent.layout.y;
              }}>
                {scoreView === 'thai' ? (
                  <ThaiGrid notes={notes} totalBeats={totalBeats} head={head} selId={selId} onNotePress={onNotePress} onBarLayout={onBarLayout} />
                ) : <ScoreSheet
                  notes={notes} bars={bars} strings={INSTR[project.instrument].strings} tabOnly={project.instrument === 'guitar'} head={head} mode={guest && mode === 'edit' ? 'view' : mode} selId={selId} loop={loop}
                  onNotePress={onNotePress} onAddAt={addAt} onBarLoop={barLoop} onBarLayout={onBarLayout}
                />}
              </View>
              {composed && mode === 'edit' ? (
                <Button kind="soft" icon="plus" label="เพิ่มห้อง" style={{ alignSelf: 'flex-start' }}
                  onPress={() => updateSection(id, { bars: bars + 1 })} />
              ) : null}
              {project.instrument === 'guitar' && section.capo ? <T v="small" muted>คาโป้ช่อง {section.capo}</T> : null}
              <Legend guitar={project.instrument === 'guitar'} />
            </View>
          </View>
        </ScrollView>

        {isExpanded && mode === 'edit' && !guest ? (
          <View testID="edit-panel" style={styles.sidePanel}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sidePanelContent}>
              {editor ?? (
                <Stack gap={S.xs}>
                  <T v="h3">ยังไม่ได้เลือกโน้ต</T>
                  <T v="small" muted>แตะโน้ตบนแผ่นเพื่อแก้ หรือกด “จุดที่ควรตรวจถัดไป”</T>
                </Stack>
              )}
            </ScrollView>
          </View>
        ) : null}
      </View>

      <View testID="score-footer" style={styles.footer}>
        <View style={styles.footerCol}>
          {editor && !isExpanded ? (
            <View style={{ gap: S.xs }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sheetExpanded ? 'ย่อตัวแก้โน้ต' : 'ขยายตัวแก้โน้ต'}
                accessibilityState={{ expanded: sheetExpanded }}
                onPress={() => setExpandedSelId((cur) => (cur === selId ? null : selId))}
                style={styles.gripBtn}>
                <View style={styles.grip} />
                <T v="label" muted>{sheetExpanded ? 'ย่อ' : 'ตัวเลือกเพิ่ม'}</T>
              </Pressable>
              {sheetExpanded ? (
                <ScrollView style={{ maxHeight: fullSheetMaxHeight }} contentContainerStyle={{ gap: S.sm }} keyboardShouldPersistTaps="handled">
                  {editor}
                </ScrollView>
              ) : compactEditor}
            </View>
          ) : transport}
        </View>
      </View>

      <ShortcutsModal visible={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </SafeAreaView>
  );
}

function ModeStrip(p: {
  mode: Mode; guitar: boolean; guest: boolean; tips: boolean; flagged: number; onStartReview: () => void;
  pickRange: boolean; hasRangeAnchor: boolean; onToggleRange: () => void;
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; onAdd: () => void; onNextFlag: () => void;
  showShortcuts: boolean; onOpenShortcuts: () => void;
}) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  if (p.mode === 'view') {
    return (
      <Stack gap={S.sm}>
        <Card style={styles.summary}>
          {p.flagged ? (
            <Row gap={S.md} wrap>
              <View style={{ flex: 1, minWidth: 180 }}>
                <T v="bodyBold">มี {p.flagged} จุดที่ควรตรวจ</T>
                <T v="small" muted>{p.guitar ? 'AI ไม่มั่นใจโน้ตหรือเทคนิค หรือโน้ตเล่นบนสายนี้ไม่ได้' : 'AI ไม่มั่นใจโน้ตหรือเทคนิค หรือโน้ตอยู่นอกบันไดเสียง'}</T>
              </View>
              {p.guest ? null : <Button label="เริ่มตรวจ" icon="flag" onPress={p.onStartReview} />}
            </Row>
          ) : (
            <Row><T v="bodyBold" color={C.mintInk}>ไม่มีโน้ตที่ต้องตรวจ</T></Row>
          )}
        </Card>
        {p.tips ? <Coach text="กด ▶ แล้วดูโน้ตสีเขียววิ่งตามเสียง แตะโน้ตตัวไหนก็ได้เพื่อฟังตัวนั้น" /> : null}
      </Stack>
    );
  }
  if (p.mode === 'practice') {
    return (
      <Stack gap={S.sm}>
        <Button kind={p.pickRange ? 'primary' : 'soft'} icon="music"
          label={p.pickRange ? 'ยกเลิกเลือกช่วง' : 'เลือกช่วงจากโน้ต'}
          accessibilityLabel={p.pickRange ? 'ยกเลิกการเลือกช่วงจากโน้ต' : 'เลือกช่วงฝึกโดยแตะโน้ตเริ่มต้นและปลายช่วง'}
          onPress={p.onToggleRange} style={{ alignSelf: 'flex-start' }} />
        {p.pickRange ? (
          <T v="small" color={C.primaryInk} accessibilityLiveRegion="polite">
            {p.hasRangeAnchor ? 'แตะโน้ตปลายช่วงบนแผ่นโน้ต' : 'แตะโน้ตเริ่มต้น แล้วแตะโน้ตปลายช่วง'}
          </T>
        ) : null}
        {p.tips ? <Coach text="เริ่มที่ 0.75× ใช้ “เลือกช่วงจากโน้ต” หรือแตะไอคอนวนที่ห้อง แล้วฝึกวนจนคล่อง กด “ช่วงถัดไป” เพื่อไปต่อ" /> : null}
      </Stack>
    );
  }
  return (
    <Stack gap={S.sm}>
      <Row gap={S.sm} wrap>
        <Button kind="ghost" icon="undo" label="เลิกทำ" disabled={!p.canUndo} onPress={p.onUndo} />
        <Button kind="ghost" icon="redo" label="ทำซ้ำ" disabled={!p.canRedo} onPress={p.onRedo} />
        <Button kind="ghost" icon="plus" label="+ โน้ต" accessibilityLabel="เพิ่มโน้ตที่ตำแหน่งเล่น" onPress={p.onAdd} />
        <Button kind="ghost" icon="flag" label={`จุดที่ควรตรวจถัดไป (${p.flagged})`} disabled={!p.flagged} onPress={p.onNextFlag} />
        {p.showShortcuts ? <Button kind="ghost" label="?" accessibilityLabel="คีย์ลัดแป้นพิมพ์" onPress={p.onOpenShortcuts} /> : null}
        {p.canUndo || p.canRedo ? <T v="label" color={C.mintInk}>บันทึกอัตโนมัติแล้ว</T> : null}
      </Row>
      {p.tips ? <Coach text="แตะโน้ตที่ผิดเพื่อแก้ แตะ + ในจังหวะว่างเพื่อเพิ่มโน้ต การแก้บันทึกให้อัตโนมัติ" /> : null}
    </Stack>
  );
}

function Coach({ text }: { text: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Row gap={S.sm} style={{ alignItems: 'flex-start' }}>
      <Mascot size={40} />
      <View style={styles.bubble}><T v="small">{text}</T></View>
    </Row>
  );
}

function Arc({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <Svg width={22} height={12}>
      <Path d="M2 10 Q 11 0 20 10" stroke={color} strokeWidth={2} fill="none" strokeDasharray={dashed ? '4 3' : undefined} strokeLinecap="round" />
    </Svg>
  );
}

function Wave() {
  const { C } = useTheme();
  return (
    <Svg width={22} height={8}>
      <Path d="M1 4 Q 3.5 0 6 4 T 11 4 T 16 4 T 21 4" stroke={C.lineStrong} strokeWidth={1.8} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

function TremoloSlash({ color }: { color: string }) {
  return (
    <Svg width={18} height={12}>
      <Path d="M2 10 L6 2 M7 10 L11 2 M12 10 L16 2" stroke={color} strokeWidth={1.8} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

function Legend({ guitar }: { guitar: boolean }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const showVib = useStore((s) => s.showVib);
  const sw = (bg: string, border?: string) => <View style={[styles.sw, { backgroundColor: bg }, border ? { borderWidth: 1, borderColor: border } : null]} />;
  return (
    <View style={styles.legend} accessibilityLabel="คำอธิบายสัญลักษณ์">
      <Row gap={4}>{sw(C.amberSoft, C.amberInk)}<T v="label" muted>? ควรตรวจ</T></Row>
      {!guitar ? <Row gap={4}>{sw(C.roseSoft, C.roseInk)}<T v="label" muted>! นอกบันไดเสียง</T></Row> : null}
      <Row gap={4}>{sw(C.playBg, C.playBorder)}<T v="label" muted>กำลังเล่น</T></Row>
      <Row gap={4}><Arc color={C.primary} /><T v="label" muted>H ตีขึ้น</T></Row>
      <Row gap={4}><Arc color={C.blue} /><T v="label" muted>P ดึงลง</T></Row>
      <Row gap={4}><Arc color={C.amberInk} dashed /><T v="label" muted>H? P? AI เดา</T></Row>
      <Row gap={4}><TremoloSlash color={C.primary} /><T v="label" muted>{'/// กรอปิ๊ก'}</T></Row>
      {showVib ? <Row gap={4}><Wave /><T v="label" muted>สั่นสาย (ทดลอง)</T></Row> : null}
      <T v="label" muted>{guitar ? 'ตัวเลข = ช่องบนสาย' : 'จุดบน/ล่าง = อ็อกเทฟสูง/ต่ำ · ตัวเลข = ช่องบนสาย'}</T>
    </View>
  );
}

const makeStyles = (C: Colors, isDark: boolean) => ({
  screen: { flex: 1, backgroundColor: C.bg },
  expandedBody: { flex: 1, flexDirection: 'row' as const, maxWidth: MAX_W_WORK, alignSelf: 'center' as const, width: '100%' as const },
  scroll: { paddingBottom: S.xl },
  col: { width: '100%' as const, maxWidth: MAX_W_WORK, alignSelf: 'center' as const, padding: S.lg, gap: S.md },
  center: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, padding: S.xl },
  sidePanel: { width: SIDE_PANEL_W, marginVertical: S.md, marginRight: S.md, backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, ...shadowsFor(isDark).shadow2 },
  sidePanelContent: { padding: S.lg },
  summary: { backgroundColor: C.surface2, padding: S.md },
  bubble: { flex: 1, backgroundColor: C.surface, borderRadius: R.md, borderWidth: 1, borderColor: C.line, padding: S.sm },
  legend: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: S.md, rowGap: S.xs },
  sw: { width: 12, height: 12, borderRadius: 3 },
  footer: { borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.surface, ...shadowsFor(isDark).shadow2 },
  footerCol: { width: '100%' as const, maxWidth: MAX_W_WORK, alignSelf: 'center' as const, paddingHorizontal: S.md, paddingVertical: S.sm, gap: S.xs },
  gripBtn: { height: TOUCH, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 4 },
  grip: { alignSelf: 'center' as const, width: 40, height: 4, borderRadius: 2, backgroundColor: C.lineStrong },
});
