/**
 * Default speaker/headphone delay for this device (SYNC-HP-PLAN Q3).
 * Web: AudioContext.outputLatency + baseLatency when the browser reports them; otherwise 0.
 * Native: 0 (the player sets it by ear with "ปรับให้ตรงเสียง").
 */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { useStore } from '@/state/store';

let cached: number | null = null;

type LatencyContext = { baseLatency?: number; outputLatency?: number; close?: () => Promise<void> };

export function defaultLatencyMs(): number {
  if (cached !== null) return cached;
  cached = 0;
  if (Platform.OS !== 'web') return cached;
  try {
    const Ctor = (globalThis as { AudioContext?: new () => LatencyContext }).AudioContext;
    if (!Ctor) return cached;
    const ctx = new Ctor();
    const sec = (ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0);
    ctx.close?.().catch(() => {});
    if (Number.isFinite(sec) && sec > 0) cached = Math.min(500, Math.round((sec * 1000) / 10) * 10);
  } catch {
    // no Web Audio: keep 0
  }
  return cached;
}

/**
 * Tap-along calibration: ms from each click being played to the user's tap, as the median of taps 3–8
 * (the first two only find the beat). Tap i answers click i. Null when fewer than three of those taps came.
 */
export function tapAlongOffsetMs(clickTimes: number[], tapTimes: number[]): number | null {
  const offsets = tapTimes.slice(2, 8).map((tap, i) => tap - clickTimes[i + 2]).filter(Number.isFinite).sort((a, b) => a - b);
  if (offsets.length < 3) return null;
  const mid = offsets.length >> 1;
  return Math.round(offsets.length % 2 ? offsets[mid] : (offsets[mid - 1] + offsets[mid]) / 2);
}

/** The delay in use: the saved value, or the device default. */
export const effectiveLatencyMs = (saved: number | null) => saved ?? defaultLatencyMs();

const noSubscribe = () => () => {};

/** Hook: the delay in use on this device, ms. The default is read on the client only, never in server render. */
export function useLatencyMs(): number {
  const saved = useStore((s) => s.latencyMs);
  const def = useSyncExternalStore(noSubscribe, defaultLatencyMs, () => 0);
  return saved ?? def;
}
