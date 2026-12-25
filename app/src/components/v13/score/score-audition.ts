import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { toneUri } from '@/lib/demo-audio';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { getV13State } from '@/state/v13-store';
import type { StudioInstrument } from '@/types/v13';

/** Light tick when a note is placed; native only (browsers have no haptics). */
export function placeTick() {
  if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

export function useScoreAudition(instrument: StudioInstrument) {
  const voices = useRef(new Map<number, AudioPlayer>());
  const request = useRef(0);
  const stop = useCallback(() => {
    request.current += 1;
    voices.current.forEach((player) => player.remove());
    voices.current.clear();
    v13AudioEngine.cancelBookedNotes();
  }, []);

  useEffect(() => stop, [stop]);

  const play = useCallback((pitches: number[], duration = 0.4, delaySec = 0) => {
    if (!pitches.length) return;
    const { prefs, transport } = getV13State();
    if (!prefs.soundEnabled || transport.masterVol <= 0) return;
    if (Platform.OS === 'web') {
      v13AudioEngine.setMasterVolume(transport.masterVol);
      pitches.forEach((midi) => v13AudioEngine.playNote(midi, instrument, duration, delaySec));
      return;
    }

    const id = request.current;
    void Promise.all(pitches.map(toneUri)).then((sources) => {
      if (id !== request.current) return;
      sources.forEach((uri, index) => {
        const midi = pitches[index];
        const pool = voices.current;
        const player = pool.get(midi) ?? createAudioPlayer(null);
        pool.delete(midi);
        pool.set(midi, player);
        if (pool.size > 8) {
          const oldest = pool.keys().next().value;
          if (oldest !== undefined) {
            pool.get(oldest)?.remove();
            pool.delete(oldest);
          }
        }
        player.volume = transport.masterVol / Math.sqrt(sources.length);
        player.replace({ uri });
        player.play();
      });
    }).catch(() => {
      if (id === request.current) stop();
    });
  }, [instrument, stop]);

  return { play, stop };
}
