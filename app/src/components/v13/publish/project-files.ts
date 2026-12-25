import * as FileSystem from 'expo-file-system/legacy';
import { Platform, Share } from 'react-native';

import type { ProjectWithCorrectionHistory } from '@/components/v13/score/editor-items';

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(bytes: Uint8Array): string {
  let encoded = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    encoded += BASE64[a >> 2] + BASE64[((a & 3) << 4) | (b >> 4)]
      + (i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >> 6)] : '=')
      + (i + 2 < bytes.length ? BASE64[c & 63] : '=');
  }
  return encoded;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isInstrument = (value: unknown) => ['phin', 'guitar', 'piano', 'khaen', 'ranat'].some((id) => id === value);
const PROJECT_KEYS = ['phin_pentatonic', 'C_major', 'D_major', 'E_major', 'F_major', 'G_major', 'A_major', 'A_minor', 'D_minor'];

export function isStudioProject(value: unknown): value is ProjectWithCorrectionHistory {
  if (!isObject(value)) return false;
  const { compositionItems, layers, refVideo, rawEvents, editOps, eq } = value;
  return [value.id, value.title, value.composer, value.lyrics].every(isText)
    && PROJECT_KEYS.some((key) => value.musicalKey === key)
    && isInstrument(value.instrument)
    && isNumber(value.updatedAt)
    && isNumber(value.bpm) && value.bpm >= 0
    && (value.strings === undefined || (isNumber(value.strings) && Number.isInteger(value.strings)
      && value.strings >= 3 && value.strings <= 6))
    && (eq === undefined || (isObject(eq) && [eq.low, eq.mid, eq.high].every((db) => isNumber(db) && Math.abs(db) <= 12)))
    && Array.isArray(compositionItems)
    && compositionItems.every((item) => {
      if (!isObject(item) || !isText(item.id) || !isNumber(item.dur) || item.dur <= 0) return false;
      if (item.type === 'chord') return isText(item.chord);
      if (![item.startMs, item.endMs].every((time) => time === undefined || isNumber(time))) return false;
      return item.type === 'rest' || (item.type === 'note' && isNumber(item.midi)
        && Number.isInteger(item.midi) && item.midi >= 0 && item.midi <= 127
        && [item.stringIdx, item.fret, item.tuplet].every((n) => n == null || isNumber(n)));
    })
    && Array.isArray(layers)
    && layers.every((layer) => isObject(layer)
      && [layer.id, layer.name, layer.color, layer.channelMode, layer.waveMode].every(isText)
      && isInstrument(layer.instrument) && isNumber(layer.volume)
      && [layer.muted, layer.solo, layer.missingMedia].every((flag) => typeof flag === 'boolean')
      && Array.isArray(layer.clips)
      && layer.clips.every((clip) => isObject(clip)
        && [clip.id, clip.name].every(isText)
        && [clip.startSec, clip.duration, clip.trimStart, clip.gain, clip.stretchRate].every(isNumber)
        && [clip.fadeIn, clip.fadeOut].every((flag) => typeof flag === 'boolean')
        && [clip.fadeInSec, clip.fadeOutSec].every((sec) => sec === undefined || isNumber(sec))
        && (clip.mediaId === null || isText(clip.mediaId))
        && (clip.uri == null || isText(clip.uri))
        && (clip.fxTag === undefined || isText(clip.fxTag))
        && Array.isArray(clip.peaks) && clip.peaks.every(isNumber)
        && (clip.synthNotes === null || (Array.isArray(clip.synthNotes) && clip.synthNotes.every(isNumber)))))
    && (refVideo === null || (isObject(refVideo) && isText(refVideo.title)
      && ((refVideo.type === 'local' && isText(refVideo.mediaId) && (refVideo.uri === undefined || isText(refVideo.uri)))
        || (refVideo.type === 'link' && [refVideo.platform, refVideo.url].every(isText)
          && [refVideo.startSec, refVideo.endSec].every(isNumber)))))
    && (rawEvents === undefined || (Array.isArray(rawEvents) && rawEvents.every((event) => isObject(event)
      && [event.start_ms, event.end_ms, event.midi_pitch, event.confidence].every(isNumber)
      && [null, 'h', 'p', '~'].includes(event.legato_marker as string | null))))
    && (editOps === undefined || (Array.isArray(editOps) && editOps.every((op) =>
      isObject(op) && isText(op.op) && isNumber(op.index) && (op.detail === undefined || isText(op.detail)))));
}

export async function deliverTextFile(
  fileName: string, content: string | Uint8Array<ArrayBuffer>, mimeType: string, noStorageMessage: string,
): Promise<boolean> {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  const write = (target: string) => typeof content === 'string'
    ? FileSystem.writeAsStringAsync(target, content)
    : FileSystem.writeAsStringAsync(target, base64(content), { encoding: FileSystem.EncodingType.Base64 });

  if (Platform.OS === 'android') {
    const { StorageAccessFramework } = FileSystem;
    const permission = await StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!permission.granted) return false;
    const name = fileName.endsWith('.musicxml') ? fileName : fileName.slice(0, fileName.lastIndexOf('.'));
    const target = await StorageAccessFramework.createFileAsync(permission.directoryUri, name, mimeType.split(';')[0]);
    await write(target);
    return true;
  }

  if (!FileSystem.cacheDirectory) throw new Error(noStorageMessage);
  const target = `${FileSystem.cacheDirectory}${encodeURIComponent(fileName)}`;
  await write(target);
  const result = await Share.share({ title: fileName, url: target });
  return result.action === Share.sharedAction;
}

export function exportBaseName(name: string): string {
  return name
    .normalize('NFC')
    .trim()
    .replace(/\.(?:mid|wav|musicxml|json|txt|html|pdf)$/i, '')
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

