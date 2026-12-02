/**
 * Cut the selected range out of a local audio file as a 16-bit PCM WAV (port of
 * web/src/segmentwav.ts). Web only: browsers can decode audio; native returns null and the caller
 * uploads the whole file with start/end instead.
 */
import { Platform } from 'react-native';

export async function selectedRangeWav(uri: string, start: number, end: number): Promise<{ blob: Blob; duration: number } | null> {
  if (Platform.OS !== 'web' || typeof AudioContext === 'undefined') return null;
  const data = await fetch(uri).then((r) => r.arrayBuffer());
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(data);
    const first = Math.max(0, Math.floor(start * buf.sampleRate));
    const last = Math.min(buf.length, Math.ceil(end * buf.sampleRate));
    const frames = Math.max(0, last - first);
    const ch = buf.numberOfChannels;
    const view = new DataView(new ArrayBuffer(44 + frames * ch * 2));
    const w = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); view.setUint32(4, 36 + frames * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, ch, true);
    view.setUint32(24, buf.sampleRate, true); view.setUint32(28, buf.sampleRate * ch * 2, true);
    view.setUint16(32, ch * 2, true); view.setUint16(34, 16, true); w(36, 'data'); view.setUint32(40, frames * ch * 2, true);
    const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
    let o = 44;
    for (let f = first; f < last; f++) {
      for (const c of chans) {
        view.setInt16(o, Math.max(-1, Math.min(1, c[f])) * 0x7fff, true);
        o += 2;
      }
    }
    return { blob: new Blob([view.buffer], { type: 'audio/wav' }), duration: frames / buf.sampleRate };
  } finally {
    void ctx.close();
  }
}
