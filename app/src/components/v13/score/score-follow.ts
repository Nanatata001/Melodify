import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/** our own smooth scroll (revealBar) ends well inside this; a scroll after it is the user's */
const OWN_SCROLL_MS = 900;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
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

let ownScrollUntil = 0;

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
  ownScrollUntil = Date.now() + OWN_SCROLL_MS;
  line.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
}

/**
 * Web: keep the line under the playhead in view while playing. Any scroll by the user (wheel, touch,
 * scrollbar, arrow/page keys) stops following until `resume` is called; it does not restart by itself.
 */
export function useFollowPlayhead(active: boolean, sec: number, bpm: number) {
  const lastBar = useRef(-1);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || !active) return;
    const pause = () => setPaused(true);
    const onScroll = () => { if (Date.now() > ownScrollUntil) pause(); };
    const onKey = (e: KeyboardEvent) => { if (SCROLL_KEYS.has(e.key)) pause(); };
    window.addEventListener('wheel', pause, { passive: true });
    window.addEventListener('touchmove', pause, { passive: true });
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('wheel', pause);
      window.removeEventListener('touchmove', pause);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, { capture: true });
      lastBar.current = -1;
      setPaused(false);
    };
  }, [active]);
  const bar = active ? barAt(sec, bpm) : -1;
  useEffect(() => {
    if (bar < 0 || bar === lastBar.current || paused) return;
    lastBar.current = bar;
    revealBar(bar);
  }, [bar, paused]);
  return { paused, resume: () => { lastBar.current = -1; setPaused(false); } };
}
