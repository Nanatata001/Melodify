import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/** after the user scrolls, following waits this long before moving the page again */
const USER_PAUSE_MS = 3500;
/** Each notation marks the line that starts at bar N with the id `<prefix>N`. */
const LINE_PREFIXES = ['score-staff-bar-', 'score-tab-bar-', 'score-thai-bar-'];

/** 0-based 4/4 bar holding `sec`, or -1. */
export function barAt(sec: number, bpm: number) {
  if (sec < 0) return -1;
  return Math.floor(sec / (bpm > 0 ? 240 / bpm : 2) + 1e-6);
}

function lineOf(prefix: string, bar: number) {
  let found: HTMLElement | undefined;
  let start = -1;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[id^="${prefix}"]`))) {
    const first = Number(el.id.slice(prefix.length));
    if (first <= bar && first > start) {
      found = el;
      start = first;
    }
  }
  return found;
}

/** The visible box of the nearest vertical scroller, or the window. */
function viewportOf(el: HTMLElement) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && p.scrollHeight > p.clientHeight) return p.getBoundingClientRect();
  }
  return { top: 0, bottom: window.innerHeight };
}

/**
 * Web: bring the line holding `bar` into view, in whichever notation sits nearest the middle of the
 * screen (the one being read). shortcut: web only, native keeps its manual scroll.
 */
export function revealBar(bar: number) {
  if (Platform.OS !== 'web' || bar < 0) return;
  const lines = LINE_PREFIXES.map((prefix) => lineOf(prefix, bar)).filter((el): el is HTMLElement => !!el);
  if (!lines.length) return;
  const view = viewportOf(lines[0]);
  const middle = (view.top + view.bottom) / 2;
  const distance = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.bottom < middle ? middle - box.bottom : box.top > middle ? box.top - middle : 0;
  };
  const line = lines.sort((a, b) => distance(a) - distance(b))[0];
  const box = line.getBoundingClientRect();
  if (box.top >= view.top && box.bottom <= view.bottom) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  line.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
}

/** Web: keep the line under the playhead in view while playing; a wheel or touch scroll by the user pauses following. */
export function useFollowPlayhead(active: boolean, sec: number, bpm: number) {
  const lastBar = useRef(-1);
  const pausedUntil = useRef(0);
  useEffect(() => {
    if (Platform.OS !== 'web' || !active) return;
    const pause = () => { pausedUntil.current = Date.now() + USER_PAUSE_MS; };
    window.addEventListener('wheel', pause, { passive: true });
    window.addEventListener('touchmove', pause, { passive: true });
    return () => {
      window.removeEventListener('wheel', pause);
      window.removeEventListener('touchmove', pause);
      lastBar.current = -1;
    };
  }, [active]);
  const bar = active ? barAt(sec, bpm) : -1;
  useEffect(() => {
    if (bar < 0 || bar === lastBar.current || Date.now() < pausedUntil.current) return;
    lastBar.current = bar;
    revealBar(bar);
  }, [bar]);
}
