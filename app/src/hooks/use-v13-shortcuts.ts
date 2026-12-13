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

export function useV13Shortcuts(enabled = true): void {
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || typeof window === 'undefined') return;

    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;

      const mod = ev.ctrlKey || ev.metaKey;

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
        const playing = getV13State().transport.playing;
        if (playing) {
          v13AudioEngine.stop();
          patchV13Transport({ playing: false });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
