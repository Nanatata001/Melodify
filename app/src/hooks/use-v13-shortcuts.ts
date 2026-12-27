/**
 * Melody Studio v1.3 — Thai-Safe Web Keyboard Shortcuts Hook
 *
 * Uses `event.code` (KeyZ, KeyY, Space, Delete, Backspace) instead of `event.key`
 * so Ctrl+Z / Ctrl+Y / Space work 100% reliably even when Thai keyboard layout is active.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { getV13State, patchV13Transport, redoV13, undoV13 } from '@/state/v13-store';

/** Shift+Esc and the top-bar ■ button: silence everything and mark the transport stopped. */
export function panicStopV13(): void {
  v13AudioEngine.stop();
  patchV13Transport({ playing: false });
}

export function useV13Shortcuts(enabled = true, onHelp?: () => void): void {
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || typeof window === 'undefined') return;

    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      // defaultPrevented: a screen (e.g. Studio) already handled the key with its own transport.
      if (ev.defaultPrevented || tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;

      const mod = ev.ctrlKey || ev.metaKey;

      if (ev.code === 'Escape' && ev.shiftKey) {
        ev.preventDefault();
        panicStopV13();
        return;
      }
      if (ev.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if (ev.key === '?' && onHelp) {
        ev.preventDefault();
        onHelp();
        return;
      }

      if (mod && ev.code === 'KeyZ' && !ev.shiftKey) {
        ev.preventDefault();
        undoV13();
        return;
      }
      if ((mod && ev.code === 'KeyY') || (mod && ev.shiftKey && ev.code === 'KeyZ')) {
        ev.preventDefault();
        redoV13();
        return;
      }
      if (ev.code === 'Space' && !mod) {
        ev.preventDefault();
        const st = getV13State();
        if (st.transport.playing) {
          v13AudioEngine.stop();
          patchV13Transport({ playing: false });
        } else {
          const project =
            st.projects.find((p) => p.id === st.activeProjectId) ?? st.projects[0];
          const resolvedUri =
            st.transport.audioSource === 'separated'
              ? project?.separatedAudioUri ?? project?.sourceAudioUri ?? null
              : st.transport.audioSource === 'original'
                ? project?.sourceAudioUri ?? project?.layers[0]?.clips[0]?.uri ?? null
                : null;
          if (resolvedUri) {
            patchV13Transport({ playing: true });
            void v13AudioEngine.play({
              uri: resolvedUri,
              startSec: st.transport.loopOn ? st.transport.loopA : st.transport.currentTimeSec,
              speed: st.transport.speed,
              masterVol: st.transport.masterVol,
              loopOn: st.transport.loopOn,
              loopA: st.transport.loopA,
              loopB: st.transport.loopB,
              onEnded: () => patchV13Transport({ playing: false, currentTimeSec: 0 }),
            });
          } else if (project && project.compositionItems.some((it) => it.type === 'note')) {
            patchV13Transport({ playing: true });
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, onHelp]);
}
