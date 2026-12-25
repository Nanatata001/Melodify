import type { StudioClip, StudioMedia, StudioProject } from '@/types/v13';

export function studioEnd(project: StudioProject) {
  return project.layers.reduce(
    (end, layer) => layer.clips.reduce((max, clip) => Math.max(max, clip.startSec + clip.duration), end),
    0,
  );
}

/** Files panel list: imported files, plus files only known from clips (projects made before the panel). */
export function studioMediaList(project: StudioProject): StudioMedia[] {
  const list = [...(project.media ?? [])];
  const known = new Set(list.map((item) => item.id));
  for (const layer of project.layers) {
    for (const clip of layer.clips) {
      if (!clip.mediaId || known.has(clip.mediaId)) continue;
      known.add(clip.mediaId);
      list.push({ id: clip.mediaId, name: clip.name, uri: clip.uri, duration: clip.duration, peaks: clip.peaks });
    }
  }
  return list;
}

/** Files of the other projects, newest project first: each once, still on this device, not already in `current`. */
export function reusableMedia(projects: StudioProject[], current: StudioProject) {
  const seen = new Set(studioMediaList(current).map((item) => item.id));
  return projects.filter((p) => p.id !== current.id).sort((a, b) => b.updatedAt - a.updatedAt)
    .map((from) => ({
      from,
      items: studioMediaList(from).filter((item) => item.uri && !seen.has(item.id) && seen.add(item.id)),
    }))
    .filter(({ items }) => items.length > 0);
}

export function clipFromMedia(item: StudioMedia, startSec: number, id: string): StudioClip {
  return {
    id, name: item.name, startSec: Math.max(0, startSec), duration: item.duration || 20, trimStart: 0, gain: 1,
    stretchRate: 1, fadeIn: false, fadeOut: false, mediaId: item.id, uri: item.uri, peaks: item.peaks, synthNotes: null,
  };
}

/** Clip starts/ends on the timeline, sorted, for ↑/↓ to jump between edits. */
export function studioEdges(project: StudioProject): number[] {
  const edges = new Set([0]);
  for (const layer of project.layers) {
    for (const clip of layer.clips) edges.add(clip.startSec).add(clip.startSec + clip.duration);
  }
  return [...edges].sort((a, b) => a - b);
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

/**
 * A waveform as one SVG path: `count` centred bars `step` apart, each as tall as the loudest peak in its
 * slice so short sounds are not skipped. One shape instead of hundreds keeps the moving playhead smooth.
 */
export function wavePath(peaks: number[], { count, step, bar, height, gain, min, radius }: {
  count: number; step: number; bar: number; height: number; gain: number; min: number; radius: number;
}) {
  const n = (value: number) => Math.round(value * 100) / 100;
  const r = Math.min(radius, bar / 2);
  let path = '';
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * peaks.length / count);
    const to = Math.max(from + 1, Math.floor((i + 1) * peaks.length / count));
    let peak = 0;
    for (let k = from; k < to; k++) peak = Math.max(peak, peaks[k] ?? 0);
    const h = Math.max(min, Math.min(gain, peak * gain));
    const corner = (dx: number, dy: number) => (r ? `a${n(r)} ${n(r)} 0 0 1 ${n(dx * r)} ${n(dy * r)}` : '');
    path += `M${n(i * step + r)} ${n((height - h) / 2)}h${n(bar - 2 * r)}${corner(1, 1)}v${n(h - 2 * r)}${corner(-1, 1)}h${n(2 * r - bar)}${corner(-1, -1)}v${n(2 * r - h)}${corner(1, -1)}z`;
  }
  return path;
}
