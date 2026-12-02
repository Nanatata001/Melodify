/** Main-thread side of on-device transcription: cut the segment, send it to the worker. */
import type { TranscriptionResult } from "../events";
import type { TranscribeOptions } from "./pipeline";

let worker: Worker | null = null;

const STEP_TH: Record<string, string> = {
  load: "กำลังโหลดโมเดล",
  model: "กำลังฟังเสียง",
  tuning: "กำลังปรับสายเพี้ยน",
  notes: "กำลังแยกโน้ต",
  onsets: "กำลังหาจุดดีด",
  tempo: "กำลังหาจังหวะ",
};

/** Mono samples of [start, end) seconds of the buffer, at the buffer's own rate. */
export function segmentMono(buf: AudioBuffer, start: number, end: number): Float32Array {
  const a = Math.max(0, Math.floor(start * buf.sampleRate));
  const b = Math.min(buf.length, Math.ceil(end * buf.sampleRate));
  const out = new Float32Array(Math.max(0, b - a));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c).subarray(a, b);
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / buf.numberOfChannels;
  }
  return out;
}

export function transcribeOnDevice(
  buf: AudioBuffer,
  start: number,
  end: number,
  opts: Omit<TranscribeOptions, "onProgress">,
  onStep: (label: string) => void,
): Promise<TranscriptionResult> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  const y = segmentMono(buf, start, end);
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => {
      const d = e.data;
      if (d.step) onStep(STEP_TH[d.step] ?? d.step);
      else if (d.result) resolve(d.result);
      else reject(new Error(d.error));
    };
    w.onerror = (e) => reject(new Error(e.message || "worker error"));
    w.postMessage({ y, sr: buf.sampleRate, opts }, [y.buffer]);
  });
}
