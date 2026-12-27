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
      list.push({ id: clip.mediaId, name: clip.fxTag ? `${clip.name} (${clip.fxTag})` : clip.name, uri: clip.uri, duration: clip.duration, peaks: clip.peaks });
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

/** Snap a moved clip flush against a neighbour's edge when it is within `reach` seconds. */
export function snapStudioClip(clip: StudioClip, others: StudioClip[], reach: number): StudioClip {
  let startSec = clip.startSec;
  let best = reach;
  for (const other of others) {
    for (const at of [other.startSec + other.duration, other.startSec - clip.duration]) {
      if (at >= 0 && Math.abs(at - clip.startSec) < best) {
        best = Math.abs(at - clip.startSec);
        startSec = at;
      }
    }
  }
  return { ...clip, startSec };
}

/** Push clips that `id` now overlaps out of its way, in their order: earlier ones left while there is room, the rest right. `before` = the clip as it was, when only its edge moved. */
export function pushStudioClips(clips: StudioClip[], id: string, before?: StudioClip): StudioClip[] {
  const anchor = clips.find((clip) => clip.id === id);
  if (!anchor) return clips;
  const middle = (clip: StudioClip) => clip.startSec + clip.duration / 2;
  const pivot = middle(before ?? anchor);
  const others = clips.filter((clip) => clip !== anchor).sort((a, b) => a.startSec - b.startSec);
  const moved = new Map<string, number>();
  const right = others.filter((clip) => middle(clip) >= pivot);
  const left = others.filter((clip) => middle(clip) < pivot);
  let limit = anchor.startSec;
  for (const clip of [...left].reverse()) {
    if (clip.startSec + clip.duration <= limit + 1e-6) break;
    limit -= clip.duration;
    moved.set(clip.id, limit);
  }
  if (limit < -1e-6) {
    // No room before it: the earlier clips close up from the start and this one follows them.
    limit = 0;
    for (const clip of left) {
      moved.set(clip.id, limit);
      limit += clip.duration;
    }
    moved.set(anchor.id, limit);
  }
  let free = (moved.get(anchor.id) ?? anchor.startSec) + anchor.duration;
  for (const clip of right) {
    if (clip.startSec >= free - 1e-6) break; // only clips that are in the way move
    moved.set(clip.id, free);
    free += clip.duration;
  }
  return clips.map((clip) => moved.has(clip.id) ? { ...clip, startSec: moved.get(clip.id)! } : clip);
}

/** Fade `id` and the clips it partly overlaps into each other, over exactly the overlap. Null when none do. */
export function crossfadeStudioClips(clips: StudioClip[], id?: string): StudioClip[] | null {
  const anchor = clips.find((clip) => clip.id === id);
  if (!anchor) return null;
  const patches = new Map<string, Partial<StudioClip>>();
  const patch = (clip: StudioClip, next: Partial<StudioClip>) => patches.set(clip.id, { ...patches.get(clip.id), ...next });
  for (const other of clips) {
    const [first, second] = anchor.startSec < other.startSec ? [anchor, other] : [other, anchor];
    const overlap = first.startSec + first.duration - second.startSec;
    // A clip that sits wholly inside another is layered on purpose, not a join.
    if (overlap < 0.01 || first.startSec === second.startSec || overlap >= second.duration) continue;
    patch(first, { fadeOut: true, fadeOutSec: overlap });
    patch(second, { fadeIn: true, fadeInSec: overlap });
  }
  return patches.size ? clips.map((clip) => ({ ...clip, ...patches.get(clip.id) })) : null;
}

/** A clip given a new length, never past the end of its file, with the part of the wave that still sounds. */
export function resizeStudioClip(clip: StudioClip, length: number, file?: StudioMedia): StudioClip {
  const rate = clip.stretchRate > 0 ? clip.stretchRate : 1;
  if (!file?.duration) return { ...clip, duration: length };
  const duration = Math.min(length, Math.max(0.05, (file.duration - clip.trimStart) / rate));
  const at = (sec: number) => Math.round(file.peaks.length * sec / file.duration);
  return { ...clip, duration, peaks: file.peaks.slice(at(clip.trimStart), at(clip.trimStart + duration * rate)) };
}

export type ClipDrag = 'move' | 'left' | 'right';

export function dragStudioClip(clip: StudioClip, mode: 'trim' | 'stretch', edge: ClipDrag, delta: number, file?: StudioMedia): StudioClip {
  if (edge === 'move') return { ...clip, startSec: Math.max(0, clip.startSec + delta) };

  const rate = clip.stretchRate > 0 ? clip.stretchRate : 1;
  const minDuration = 0.05;
  if (edge === 'right' && mode === 'trim' && file) return resizeStudioClip(clip, Math.max(minDuration, clip.duration + delta), file);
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
  const next = { ...clip, startSec, duration, trimStart, peaks };
  if (edge === 'left' && mode === 'trim' && file) return resizeStudioClip(next, duration, file);
  return { ...next, stretchRate: mode === 'stretch' ? rate * clip.duration / duration : rate };
}

/**
 * A waveform as one SVG path: `count` centred bars `step` apart, each as tall as the loudest peak in its
 * slice so short sounds are not skipped. `level` scales bars by position [0..1], `only` picks bars by peak. One shape instead of hundreds keeps the moving playhead smooth.
 */
export function wavePath(peaks: number[], { count, step, bar, height, gain, min, radius, level, only }: {
  count: number; step: number; bar: number; height: number; gain: number; min: number; radius: number;
  level?: (at: number) => number; only?: (peak: number) => boolean;
}) {
  const n = (value: number) => Math.round(value * 100) / 100;
  const r = Math.min(radius, bar / 2);
  let path = '';
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * peaks.length / count);
    const to = Math.max(from + 1, Math.floor((i + 1) * peaks.length / count));
    let peak = 0;
    for (let k = from; k < to; k++) peak = Math.max(peak, peaks[k] ?? 0);
    if (only && !only(peak)) continue;
    const h = Math.max(min, Math.min(gain, peak * gain * (level?.((i + 0.5) / count) ?? 1)));
    const corner = (dx: number, dy: number) => (r ? `a${n(r)} ${n(r)} 0 0 1 ${n(dx * r)} ${n(dy * r)}` : '');
    path += `M${n(i * step + r)} ${n((height - h) / 2)}h${n(bar - 2 * r)}${corner(1, 1)}v${n(h - 2 * r)}${corner(-1, 1)}h${n(2 * r - bar)}${corner(-1, -1)}v${n(2 * r - h)}${corner(1, -1)}z`;
  }
  return path;
}
