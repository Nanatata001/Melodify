import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { resolvePlayableClips, v13AudioEngine } from '@/lib/v13/audio-engine';
import { getActiveV13Project, getV13State, patchV13Transport, updateActiveV13Project } from '@/state/v13-store';
import type { StudioProject } from '@/types/v13';

import { studioEnd } from './studio-math';

let engineStarting = false;

export function useStudioPlayback(project: StudioProject, onNotice: (key: string | null) => void) {
  const request = useRef(0);
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const { id } = project;
  const mix = JSON.stringify(resolvePlayableClips(project.layers));
  const lastMix = useRef(mix);

  const stop = useCallback((reset = true) => {
    request.current += 1;
    v13AudioEngine.stop();
    patchV13Transport({ playing: false, ...(reset ? { currentTimeSec: 0 } : {}) });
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
      // The engine takes a source span; Studio stores the visible (stretched) duration.
      const layers = active.layers.map((layer) => ({
        ...layer, clips: layer.clips.map((clip) => ({ ...clip, duration: clip.duration * clip.stretchRate })),
      }));
      await v13AudioEngine.playLayers({
        ...transport, layers, fallbackUri, startSec: currentTimeSec,
        onEnded: () => {
          if (request.current === token) patchV13Transport({ playing: false });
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

  return { stop, seek, toggle, loading };
}
