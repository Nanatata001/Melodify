/**
 * Section playback for the score workspace (expo-audio).
 *
 * One AudioPlayer plays a clip (the user's recording, the demo stand-in, or the note render);
 * a second one plays single-note previews. While playing we poll `currentTime` every animation
 * frame (status events are too coarse for note highlighting) and publish the position to a tiny
 * external store, so only the notes whose "playing" flag flips re-render.
 *
 * TIMING (docs/plans/SYNC-HP-PLAN.md): everything runs on real ms from the section start.
 * t = (player.currentTime − clip start) × 1000 − latencyMs. The sounding note is the one with
 * startMs <= t < endMs (latest start wins). PLAYHEAD RULE (owner): while playing, the line JUMPS to
 * the startMs of the latest started note (no smooth motion); when paused it is the exact position.
 * Beats are only for drawing on the sheet/timeline (ms → beat through the time map).
 */
import { useI18n } from '@/lib/v13/i18n';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioStatus } from 'expo-audio';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { toneUri, type ClipSource } from './demo-audio';
import { beatToMs, msToBeat, noteAtMs, onsetSpanAt, type TimeMap } from './time-map';

// ------------------------------------------------------------ playhead store

export type HeadSnap = {
  /** exact position, ms from the section start (after the latency offset) */
  ms: number;
  /** exact position in sheet beats (ms mapped through the time map) */
  beat: number;
  /** where the line is drawn, in beats: onset of the sounding note while playing, exact when paused */
  head: number;
  /** id of the note sounding now, -1 if none or paused */
  noteId: number;
  playing: boolean;
};

export type HeadStore = {
  get: () => HeadSnap;
  set: (patch: Partial<HeadSnap>) => void;
  subscribe: (l: () => void) => () => void;
};

export function createHeadStore(): HeadStore {
  let snap: HeadSnap = { ms: 0, beat: 0, head: 0, noteId: -1, playing: false };
  const ls = new Set<() => void>();
  return {
    get: () => snap,
    set(patch) {
      const next = { ...snap, ...patch };
      if (next.ms === snap.ms && next.beat === snap.beat && next.head === snap.head && next.noteId === snap.noteId && next.playing === snap.playing) return;
      snap = next;
      ls.forEach((l) => l());
    },
    subscribe(l) {
      ls.add(l);
      return () => {
        ls.delete(l);
      };
    },
  };
}

/** Subscribe to a slice of the playhead. Return primitives so unrelated frames do not re-render. */
export function useHead<T>(store: HeadStore, sel: (s: HeadSnap) => T): T {
  return useSyncExternalStore(store.subscribe, () => sel(store.get()), () => sel(store.get()));
}

// ------------------------------------------------------------ player hook

export type Loop = { on: boolean; a: number; b: number };

export type SectionPlayerConfig = {
  /** real time ↔ beats for the current notes (lib/time-map.ts) */
  timeMap: TimeMap;
  speed: number;
  /** loop range in sheet beats; converted to real ms through the time map */
  loop: Loop;
  /** speaker delay for this device, ms (positive = highlight later) */
  latencyMs: number;
  /** where to play from; a new function identity means "the source changed" */
  resolveSource: () => Promise<ClipSource>;
};

let audioModeSet = false;
function ensureAudioMode() {
  if (audioModeSet || Platform.OS === 'web') return;
  audioModeSet = true;
  setAudioModeAsync({ playsInSilentMode: true }).catch(() => {
    audioModeSet = false;
  });
}

/** Speed change keeps the key (time-stretch with pitch correction). */
function setRateKeepKey(p: AudioPlayer, rate: number) {
  p.shouldCorrectPitch = true;
  p.setPlaybackRate(rate, 'high');
}

async function waitLoaded(p: AudioPlayer, cancelled: () => boolean, ms = 5000) {
  const t0 = Date.now();
  while (!p.isLoaded && !cancelled() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 30));
}

async function playTone(p: AudioPlayer, midi: number) {
  const uri = await toneUri(midi);
  p.replace({ uri });
  p.play();
}

/**
 * Players are created lazily (first play), never during render: web static rendering has no
 * `Audio`, so useAudioPlayer() would crash the server render.
 */
function createPlayers() {
  let main: AudioPlayer | null = null;
  let tone: AudioPlayer | null = null;
  let onStatus: (s: AudioStatus) => void = () => {};
  return {
    main(): AudioPlayer {
      if (!main) {
        ensureAudioMode();
        main = createAudioPlayer(null, { updateInterval: 250 });
        main.addListener('playbackStatusUpdate', (s: AudioStatus) => onStatus(s));
      }
      return main;
    },
    tone(): AudioPlayer {
      if (!tone) {
        ensureAudioMode();
        tone = createAudioPlayer(null);
      }
      return tone;
    },
    peek: () => main,
    setOnStatus(fn: (s: AudioStatus) => void) {
      onStatus = fn;
    },
    release() {
      try {
        main?.remove();
        tone?.remove();
      } catch {
        // already released
      }
      main = null;
      tone = null;
    },
  };
}

type Runtime = {
  run: number;
  raf: number;
  playing: boolean;
  pending: boolean;
  ended: boolean;
  src: ClipSource | null;
  loadedUri: string;
  /** ms where this run started (audio position) */
  from: number;
  /** ms where this run stops or loops (audio position) */
  end: number;
};

/** Loop end / section end in real ms. */
function endMsOf(c: SectionPlayerConfig): number {
  const m = c.timeMap;
  return c.loop.on ? Math.min(beatToMs(m, c.loop.b), m.durationMs) : m.durationMs;
}

export function useSectionPlayer(cfg: SectionPlayerConfig) {
  const [pl] = useState(createPlayers);
  const [head] = useState(createHeadStore);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loopCount, setLoopCount] = useState(0);
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);

  const cfgRef = useRef(cfg);
  const rt = useRef<Runtime>({ run: 0, raf: 0, playing: false, pending: false, ended: false, src: null, loadedUri: '', from: 0, end: 0 });
  // functions that call each other through refs, so the rAF loop always sees the latest
  const beginRef = useRef<(fromMs: number) => void>(() => {});
  const frameRef = useRef<() => void>(() => {});
  const tickRef = useRef<() => void>(() => {});

  useEffect(() => {
    cfgRef.current = cfg;
  });

  /** Publish position `t` (ms, latency already removed). */
  const publish = useCallback((t: number, isPlaying: boolean) => {
    const m = cfgRef.current.timeMap;
    const ms = Math.max(0, t);
    const beat = Math.max(0, msToBeat(m, ms));
    if (!isPlaying) {
      head.set({ ms, beat, head: beat, noteId: -1, playing: false });
      return;
    }
    const on = onsetSpanAt(m, ms);
    head.set({
      ms, beat, head: on ? msToBeat(m, on.startMs) : 0, noteId: noteAtMs(m, ms)?.id ?? -1, playing: true,
    });
  }, [head]);

  const halt = useCallback((ms: number) => {
    const r = rt.current;
    r.playing = false;
    r.pending = false;
    r.run++;
    cancelAnimationFrame(r.raf);
    pl.peek()?.pause();
    setPlaying(false);
    setLoading(false);
    publish(ms, false);
  }, [pl, publish]);

  useEffect(() => {
    beginRef.current = async (fromMs: number) => {
      const r = rt.current;
      const my = ++r.run;
      const c = cfgRef.current;
      r.pending = true;
      r.ended = false;
      r.from = fromMs;
      r.end = endMsOf(c);
      const live = () => my === r.run && r.playing;
      const player = pl.main();
      try {
        if (!r.src || r.loadedUri !== r.src.uri) setLoading(true);
        const src = await c.resolveSource();
        if (!live()) return;
        if (r.loadedUri !== src.uri) {
          player.replace({ uri: src.uri });
          r.loadedUri = src.uri;
          await waitLoaded(player, () => !live());
          if (!live()) return;
        }
        setRateKeepKey(player, cfgRef.current.speed);
        await player.seekTo(src.start + fromMs / 1000);
        if (!live()) return;
        r.src = src;
        player.play();
        r.pending = false;
        setLoading(false);
      } catch {
        if (my !== r.run) return;
        setError('errPlay');
        halt(fromMs);
      }
    };

    frameRef.current = () => {
      const r = rt.current;
      if (!r.playing) return;
      r.raf = requestAnimationFrame(() => frameRef.current());
      tickRef.current();
    };

    // also driven by status events, so loops wrap while frames are paused (background tab/app)
    tickRef.current = () => {
      const r = rt.current;
      if (!r.playing || r.pending || !r.src) return;
      const c = cfgRef.current;
      const player = pl.peek();
      if (!player) return;
      // where the audio is (loop/end checks) vs what the listener hears now (highlight)
      const pos = (player.currentTime - r.src.start) * 1000;
      if (pos >= r.end - 1 || r.ended) {
        if (c.loop.on) {
          setLoopCount((n) => n + 1);
          const a = beatToMs(c.timeMap, c.loop.a);
          publish(a, true);
          beginRef.current(a);
        } else {
          halt(0);
        }
        return;
      }
      // never show a spot before where this run started (the first frames after a seek)
      publish(Math.max(r.from, pos - c.latencyMs), true);
    };
  });

  // end of clip and web autoplay errors arrive as status events
  useEffect(() => {
    pl.setOnStatus((s: AudioStatus) => {
      const r = rt.current;
      if (s.didJustFinish) r.ended = true;
      if (r.playing) tickRef.current();
      if (s.error && r.playing && !r.pending) {
        setError('errPlay');
        halt(head.get().ms);
      }
    });
  }, [pl, halt, head]);

  // stop the loop and release the players on unmount
  useEffect(() => {
    const r = rt.current;
    return () => {
      r.playing = false;
      r.run++;
      r.loadedUri = '';
      r.src = null;
      cancelAnimationFrame(r.raf);
      pl.release();
    };
  }, [pl]);

  const play = useCallback(() => {
    const r = rt.current;
    if (r.playing) return;
    const c = cfgRef.current;
    const m = c.timeMap;
    let from = head.get().ms;
    if (c.loop.on) {
      const a = beatToMs(m, c.loop.a);
      if (from < a || from >= endMsOf(c)) from = a;
    }
    if (from >= m.durationMs - 1) from = 0;
    r.playing = true;
    setError(null);
    setPlaying(true);
    publish(from, true);
    beginRef.current(from);
    cancelAnimationFrame(r.raf);
    r.raf = requestAnimationFrame(() => frameRef.current());
  }, [head, publish]);

  const pause = useCallback(() => {
    if (!rt.current.playing) return;
    halt(head.get().ms);
  }, [halt, head]);

  const toggle = useCallback(() => (rt.current.playing ? pause() : play()), [pause, play]);

  /** Move to `ms` (real time). While playing, playback continues from there. */
  const seekMs = useCallback((ms: number) => {
    if (!Number.isFinite(ms)) return; // never hand NaN to the audio element
    const t = Math.max(0, Math.min(ms, cfgRef.current.timeMap.durationMs));
    if (rt.current.playing) {
      publish(t, true);
      beginRef.current(t);
    } else publish(t, false);
  }, [publish]);

  /** Move to a sheet position in beats (timeline taps, loop points). */
  const seek = useCallback((beat: number) => seekMs(beatToMs(cfgRef.current.timeMap, beat)), [seekMs]);

  const resetLoops = useCallback(() => setLoopCount(0), []);

  const previewMidi = useCallback((midi: number) => {
    playTone(pl.tone(), midi).catch(() => {});
  }, [pl]);

  // live speed change keeps the key; no restart needed
  useEffect(() => {
    const p = pl.peek();
    if (p && rt.current.playing && !rt.current.pending) setRateKeepKey(p, cfg.speed);
  }, [pl, cfg.speed]);

  // loop range changed while playing: new end, and jump in if we are outside it
  const { on: loopOn, a: loopA, b: loopB } = cfg.loop;
  useEffect(() => {
    const r = rt.current;
    if (!r.playing) return;
    const c = cfgRef.current;
    r.end = endMsOf(c);
    const cur = head.get().ms;
    const a = beatToMs(c.timeMap, loopA);
    if (loopOn && (cur < a || cur >= beatToMs(c.timeMap, loopB))) {
      publish(a, true);
      beginRef.current(a);
    }
  }, [loopOn, loopA, loopB, head, publish]);

  // notes changed (edits): the section end may move
  const { timeMap } = cfg;
  useEffect(() => {
    if (rt.current.playing) rt.current.end = endMsOf(cfgRef.current);
  }, [timeMap]);

  // source changed (listen mode, edited notes): restart from here while playing, else warm the cache
  const { resolveSource } = cfg;
  useEffect(() => {
    if (rt.current.playing) {
      beginRef.current(head.get().ms);
      return;
    }
    const t = setTimeout(() => {
      resolveSource().catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [resolveSource, head]);

  return { head, playing, loading, loopCount, error: error && t(error), play, pause, toggle, seek, seekMs, resetLoops, previewMidi };
}

export type SectionPlayer = ReturnType<typeof useSectionPlayer>;
