import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { resolvePlayableClips, v13AudioEngine } from '@/lib/v13/audio-engine';
import { getActiveV13Project, getV13State, patchV13Transport, updateActiveV13Project } from '@/state/v13-store';
import type { StudioProject } from '@/types/v13';

import { studioEdges, studioEnd } from './studio-math';

let engineStarting = false;

export function useStudioPlayback(project: StudioProject, onNotice: (key: string | null) => void) {
  const request = useRef(0);
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const { id } = project;
  const mix = JSON.stringify(resolvePlayableClips(project.layers));
  const lastMix = useRef(mix);
  const { eq } = project;
  useEffect(() => v13AudioEngine.setEq(eq), [eq]);

  const startedAt = useRef(0);
  const scrubResume = useRef<boolean | null>(null);

  // Like Premiere/Audition: the first ■ returns to where play started, a second ■ goes to 0.
  const stop = useCallback((reset = true) => {
    request.current += 1;
    v13AudioEngine.stop();
    const current = getV13State().transport.currentTimeSec;
    const home = Math.abs(current - startedAt.current) > 0.01 ? startedAt.current : 0;
    if (reset) startedAt.current = 0;
    patchV13Transport({ playing: false, ...(reset ? { currentTimeSec: home } : {}) });
  }, []);

  useFocusEffect(useCallback(() => {
    const unsubscribe = v13AudioEngine.onTimeUpdate((currentTimeSec) => patchV13Transport({ currentTimeSec }));
    return () => {
      unsubscribe();
      stop(false);
    };
  }, [stop]));

  const playFrom = useCallback(async (currentTimeSec: number) => {
    if (engineStarting) return;
    const active = getActiveV13Project();
    if (active?.id !== id) return;
    onNotice(null);
    startedAt.current = currentTimeSec;
    const token = ++request.current;
    const transport = getV13State().transport;
    const hasClips = active.layers.some((layer) => layer.clips.length > 0);
    const fallbackUri = hasClips ? null : active.sourceAudioUri;
    if (!resolvePlayableClips(active.layers).length && !fallbackUri) {
      if (!hasClips && active.refVideo?.type === 'local') {
        if (active.videoHidden) updateActiveV13Project((p) => ({ ...p, videoHidden: false }), { recordUndo: false });
        patchV13Transport({ playing: true, currentTimeSec });
        return;
      }
      if (transport.playing) stop(false);
      onNotice(hasClips ? 'noAudibleClip' : 'noAudioClip');
      return;
    }
    pending.current = true;
    engineStarting = true;
    setLoading(true);
    try {
      await v13AudioEngine.playLayers({
        ...transport, layers: active.layers, fallbackUri, startSec: currentTimeSec, useEq: true,
        onEnded: () => {
          // back to where play began, as ■ does: left at the end, the next ▶ would play the last instant only
          if (request.current === token) patchV13Transport({ playing: false, currentTimeSec: startedAt.current });
        },
      });
      if (request.current !== token) {
        v13AudioEngine.stop();
        return;
      }
      const playing = v13AudioEngine.isPlaying();
      patchV13Transport({ playing });
      if (!playing && currentTimeSec === 0) onNotice('clipLoadFailed');
    } catch {
      if (request.current === token) {
        stop(false);
        onNotice('clipLoadFailed');
      }
    } finally {
      pending.current = false;
      engineStarting = false;
      setLoading(false);
    }
  }, [id, onNotice, stop]);

  useEffect(() => {
    const changed = lastMix.current !== mix;
    const { transport } = getV13State();
    if (loading) return;
    lastMix.current = mix;
    if (changed && transport.playing) void playFrom(transport.currentTimeSec);
  }, [mix, loading, playFrom]);

  const seek = (currentTimeSec: number) => {
    if (engineStarting || !Number.isFinite(currentTimeSec)) return;
    const sec = Math.max(0, currentTimeSec);
    patchV13Transport({ currentTimeSec: sec });
    if (getV13State().transport.playing && v13AudioEngine.isPlaying()) void playFrom(sec);
  };

  const toggle = () => {
    if (getV13State().transport.playing || pending.current) stop(false);
    else {
      const current = getV13State().transport.currentTimeSec;
      const end = studioEnd(project);
      void playFrom(end > 0 && current >= end ? 0 : current);
    }
  };

  /** Dragging the playhead: audio pauses while dragging and resumes from the drop point. */
  const scrub = (sec: number, done: boolean) => {
    if (!Number.isFinite(sec)) return;
    if (scrubResume.current === null) {
      scrubResume.current = getV13State().transport.playing || pending.current;
      if (scrubResume.current) stop(false);
    }
    patchV13Transport({ currentTimeSec: Math.max(0, sec) });
    if (!done) return;
    const resume = scrubResume.current;
    scrubResume.current = null;
    if (resume) void playFrom(Math.max(0, sec));
  };

  const playFromIn = () => {
    const { loopA } = getV13State().transport;
    stop(false);
    patchV13Transport({ currentTimeSec: loopA });
    void playFrom(loopA);
  };

  return { stop, seek, toggle, loading, scrub, playFromIn };
}

type StudioKeys = ReturnType<typeof useStudioPlayback>;

/** Premiere-style transport keys for the Studio, on web. Uses `event.code` so a Thai layout works too. */
export function useStudioKeys(project: StudioProject, playback: StudioKeys, enabled: boolean) {
  const onKeyDown = useEffectEvent((ev: KeyboardEvent) => {
    const target = ev.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (ev.defaultPrevented || tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    // A focused button keeps Space/Enter for itself (keyboard users press it on purpose).
    if (ev.code === 'Space' && (tag === 'button' || target?.getAttribute('role') === 'button')) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.altKey || (ev.code === 'KeyX' ? !(mod && ev.shiftKey) : mod)) return;
    const p = project;
    const pb = playback;
    const { currentTimeSec: now, loopOn, loopA, loopB } = getV13State().transport;
    const end = studioEnd(p);
    const setLoop = (on: boolean, a: number, b: number) => {
      v13AudioEngine.setLoop(on, a, b);
      patchV13Transport({ loopOn: on, loopA: a, loopB: b });
    };
    const actions: Record<string, () => void> = {
      Space: () => (ev.shiftKey ? pb.playFromIn() : pb.toggle()),
      KeyK: () => { if (getV13State().transport.playing) pb.stop(false); },
      KeyL: () => { if (!getV13State().transport.playing) pb.toggle(); },
      KeyJ: () => pb.seek(Math.max(0, now - 5)),
      Home: () => pb.seek(0),
      End: () => pb.seek(end),
      ArrowLeft: () => pb.seek(Math.max(0, now - (ev.shiftKey ? 1 : 0.1))),
      ArrowRight: () => pb.seek(Math.min(end, now + (ev.shiftKey ? 1 : 0.1))),
      ArrowUp: () => pb.seek(studioEdges(p).reverse().find((t) => t < now - 0.01) ?? 0),
      ArrowDown: () => pb.seek(studioEdges(p).find((t) => t > now + 0.01) ?? end),
      // I / O mark the loop's in and out; the other end stays if it still makes sense, else sits 4 s away.
      KeyI: () => setLoop(true, now, loopOn && loopB > now + 0.25 ? loopB : now + 4),
      KeyO: () => setLoop(true, loopOn && loopA < now - 0.25 ? loopA : Math.max(0, now - 4), Math.max(now, 0.25)),
      KeyX: () => setLoop(false, loopA, loopB),
    };
    const run = actions[ev.code];
    if (!run) return;
    ev.preventDefault();
    run();
  });
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const listener = (ev: KeyboardEvent) => onKeyDown(ev);
    // Capture phase so the app-wide Space handler (use-v13-shortcuts) sees defaultPrevented and steps aside.
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, [enabled]);
}
