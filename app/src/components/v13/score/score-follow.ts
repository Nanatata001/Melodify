import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/** after the user scrolls, following waits this long before moving the page again */
const USER_PAUSE_MS = 3500;
const ROW_BARS = 4; // keep in step with tab-engraving.tsx

/** Row of the TAB engraving holding `sec`, or -1. */
export function followRow(sec: number, bpm: number) {
  if (sec < 0) return -1;
  const barSec = bpm > 0 ? 240 / bpm : 2;
  return Math.floor(Math.floor(sec / barSec) / ROW_BARS);
}

/**
 * Web: keep the TAB row under the playhead in view while playing; a wheel/touch/key scroll by the
 * user pauses following for a few seconds. shortcut: web only, native keeps its manual scroll.
 */
export function useFollowPlayhead(active: boolean, sec: number, bpm: number) {
  const lastRow = useRef(-1);
  const pausedUntil = useRef(0);
  useEffect(() => {
    if (Platform.OS !== 'web' || !active) return;
    const pause = () => { pausedUntil.current = Date.now() + USER_PAUSE_MS; };
    window.addEventListener('wheel', pause, { passive: true });
    window.addEventListener('touchmove', pause, { passive: true });
    return () => {
      window.removeEventListener('wheel', pause);
      window.removeEventListener('touchmove', pause);
      lastRow.current = -1;
    };
  }, [active]);
  const row = active ? followRow(sec, bpm) : -1;
  useEffect(() => {
    if (Platform.OS !== 'web' || row < 0 || row === lastRow.current || Date.now() < pausedUntil.current) return;
    lastRow.current = row;
    const el = document.getElementById(`score-tab-row-${row}`);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [row]);
}
