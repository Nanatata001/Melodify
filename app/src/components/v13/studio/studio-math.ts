import type { StudioClip, StudioProject } from '@/types/v13';

export function studioEnd(project: StudioProject) {
  return project.layers.reduce(
    (end, layer) => layer.clips.reduce((max, clip) => Math.max(max, clip.startSec + clip.duration), end),
    0,
  );
}

export function timecode(seconds: number) {
  const tenths = Math.floor(Math.max(0, seconds) * 10);
  const minutes = String(Math.floor(tenths / 600)).padStart(2, '0');
  return `${minutes}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

export function splitStudioClip(clip: StudioClip, at: number, newId: string): [StudioClip, StudioClip] | null {
  const offset = at - clip.startSec;
  if (!Number.isFinite(offset) || offset < 0.05 || clip.duration - offset < 0.05) return null;
  const peakIndex = Math.round(clip.peaks.length * offset / clip.duration);
  return [
    { ...clip, duration: offset, fadeOut: false, peaks: clip.peaks.slice(0, peakIndex) },
    {
      ...clip, id: newId, startSec: at, duration: clip.duration - offset, fadeIn: false,
      trimStart: clip.trimStart + offset * clip.stretchRate, peaks: clip.peaks.slice(peakIndex),
    },
  ];
}

export type ClipDrag = 'move' | 'left' | 'right';

export function dragStudioClip(clip: StudioClip, mode: 'trim' | 'stretch', edge: ClipDrag, delta: number): StudioClip {
  if (edge === 'move') return { ...clip, startSec: Math.max(0, clip.startSec + delta) };

  const rate = clip.stretchRate > 0 ? clip.stretchRate : 1;
  const minDuration = 0.05;
  let startSec = clip.startSec;
  let duration = clip.duration;
  let trimStart = clip.trimStart;
  let peaks = clip.peaks;
  if (edge === 'right') {
    const endDelta = mode === 'trim' ? Math.min(0, delta) : delta;
    duration = Math.max(minDuration, clip.duration + endDelta);
    if (mode === 'trim') peaks = peaks.slice(0, Math.round(peaks.length * duration / clip.duration));
  } else {
    const first = mode === 'trim' ? Math.max(-startSec, -trimStart / rate) : -startSec;
    const shift = Math.max(first, Math.min(clip.duration - minDuration, delta));
    startSec += shift;
    duration -= shift;
    if (mode === 'trim') {
      trimStart += shift * rate;
      if (shift > 0) peaks = peaks.slice(Math.round(peaks.length * shift / clip.duration));
    }
  }
  return { ...clip, startSec, duration, trimStart, peaks, stretchRate: mode === 'stretch' ? rate * clip.duration / duration : rate };
}
