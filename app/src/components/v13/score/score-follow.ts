import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/** our own smooth scroll (revealTime) ends well inside this; a scroll after it is the user's */
const OWN_SCROLL_MS = 900;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
/** Each notation marks the line that starts at bar N with the id `<prefix>N`. */
const LINE_PREFIXES = ['score-staff-bar-', 'score-tab-bar-', 'score-thai-bar-'];
const BEATS = 4; // in a bar

const beatSec = (bpm: number) => (bpm > 0 ? 60 / bpm : 0.5);
const beatAt = (sec: number, bpm: number) => (sec < 0 ? -1 : Math.floor(sec / beatSec(bpm) + 1e-6));

/** 0-based 4/4 bar holding `sec`, or -1. */
export const barAt = (sec: number, bpm: number) => Math.floor(beatAt(sec, bpm) / BEATS);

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

/** The nearest parent that really scrolls along `axis`. */
function scrollerOf(el: HTMLElement, axis: 'X' | 'Y') {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p)[`overflow${axis}`];
    if ((overflow === 'auto' || overflow === 'scroll') && (axis === 'X' ? p.scrollWidth > p.clientWidth : p.scrollHeight > p.clientHeight)) return p;
  }
}

let ownScrollUntil = 0;

/** TAB and the Thai table are wider than a phone: turn their page, at once, when `beat` (0-based) is outside it. */
function revealBeat(line: HTMLElement, beat: number) {
  const tab = line.id.startsWith('score-tab');
  if (!tab && !line.id.startsWith('score-thai')) return;
  const mark = document.getElementById(tab ? `score-tab-at-${Math.floor(beat / BEATS)}` : `score-thai-room-${beat}`);
  const scroller = mark && scrollerOf(mark, 'X');
  if (!scroller) return;
  const box = mark.getBoundingClientRect(); // a bar in the TAB, one beat in the table
  const width = tab ? box.width / BEATS : box.width;
  const from = box.left - scroller.getBoundingClientRect().left + scroller.scrollLeft + (tab ? width * (beat % BEATS) : 0);
  if (from >= scroller.scrollLeft && from + width <= scroller.scrollLeft + scroller.clientWidth) return;
  ownScrollUntil = Date.now() + OWN_SCROLL_MS;
  // `scroll`, for React Native Web puts a scrollTo of its own on a ScrollView's element
  scroller.scroll({ left: from + width <= scroller.clientWidth ? 0 : from - 16 });
}

/**
 * Web: bring the beat at `sec` into view, in whichever notation sits nearest the middle of the
 * screen (the one being read). shortcut: web only, native keeps its manual scroll.
 */
export function revealTime(sec: number, bpm: number) {
  const beat = beatAt(sec, bpm);
  if (Platform.OS !== 'web' || beat < 0) return;
  const lines = LINE_PREFIXES.map((prefix) => lineOf(prefix, Math.floor(beat / BEATS))).filter((el): el is HTMLElement => !!el);
  if (!lines.length) return;
  const view = scrollerOf(lines[0], 'Y')?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const middle = (view.top + view.bottom) / 2;
  const distance = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.bottom < middle ? middle - box.bottom : box.top > middle ? box.top - middle : 0;
  };
  const line = lines.sort((a, b) => distance(a) - distance(b))[0];
  revealBeat(line, beat);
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
  const lastBeat = useRef(-1);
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
      lastBeat.current = -1;
      setPaused(false);
    };
  }, [active]);
  const beat = active ? beatAt(sec, bpm) : -1;
  useEffect(() => {
    if (beat < 0 || beat === lastBeat.current || paused) return;
    lastBeat.current = beat;
    revealTime(beat * beatSec(bpm), bpm);
  }, [beat, bpm, paused]);
  return { paused, resume: () => { lastBeat.current = -1; setPaused(false); } };
}
