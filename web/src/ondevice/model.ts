/**
 * basic-pitch (ICASSP 2022, Apache-2.0) run window by window, exactly like
 * basic_pitch.inference.run_inference: 2 s windows overlapping by 30 frames, half the
 * overlap trimmed from each side, trimmed to the original length.
 */
import { mat, type Mat } from "./dsp";

export const SR = 22050;
export const HOP = 256;
export const AUDIO_N_SAMPLES = SR * 2 - HOP; // 43844
export const ANNOT_N_FRAMES = Math.floor(SR / HOP) * 2; // 172
const N_OVERLAP_FRAMES = 30;
const OVERLAP_LEN = N_OVERLAP_FRAMES * HOP;
const WIN_HOP = AUDIO_N_SAMPLES - OVERLAP_LEN;
export const N_NOTE_BINS = 88;
export const N_CONTOUR_BINS = 264;

export interface ModelOutput {
  note: Mat;
  onset: Mat;
  contour: Mat;
}

/** Runs n windows (n x AUDIO_N_SAMPLES samples) and returns flat n x 172 x bins outputs. */
export type ModelRunner = (windows: Float32Array, n: number) => Promise<{ note: Float32Array; onset: Float32Array; contour: Float32Array }>;

/** Minimal slice of the onnxruntime API we use, so the same code runs in the browser and in Node. */
export interface OrtLike {
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
  InferenceSession: { create(model: string | Uint8Array, opts?: object): Promise<OrtSession> };
}
interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>>;
}

export async function ortRunner(ort: OrtLike, model: string | Uint8Array, opts: object = {}): Promise<ModelRunner> {
  const session = await ort.InferenceSession.create(model, opts);
  return async (windows, n) => {
    const out = await session.run({ "serving_default_input_2:0": new ort.Tensor("float32", windows, [n, AUDIO_N_SAMPLES, 1]) });
    return {
      note: out["StatefulPartitionedCall:1"].data as Float32Array,
      onset: out["StatefulPartitionedCall:2"].data as Float32Array,
      contour: out["StatefulPartitionedCall:0"].data as Float32Array,
    };
  };
}

/** y: mono float32 at 22050 Hz. `batch` windows go to the model per call. */
export async function runBasicPitch(y: Float32Array, run: ModelRunner, batch = 8): Promise<ModelOutput> {
  const padded = new Float32Array(OVERLAP_LEN / 2 + y.length);
  padded.set(y, OVERLAP_LEN / 2);
  const starts: number[] = [];
  for (let i = 0; i < padded.length; i += WIN_HOP) starts.push(i);
  const keep = ANNOT_N_FRAMES - N_OVERLAP_FRAMES; // frames kept per window
  const nOut = Math.floor((y.length * Math.floor(SR / HOP)) / SR);
  const total = Math.min(nOut, starts.length * keep);
  const res: ModelOutput = { note: mat(total, N_NOTE_BINS), onset: mat(total, N_NOTE_BINS), contour: mat(total, N_CONTOUR_BINS) };
  const half = N_OVERLAP_FRAMES / 2;

  for (let b0 = 0; b0 < starts.length; b0 += batch) {
    const n = Math.min(batch, starts.length - b0);
    const win = new Float32Array(n * AUDIO_N_SAMPLES);
    for (let k = 0; k < n; k++) {
      const s = starts[b0 + k];
      win.set(padded.subarray(s, Math.min(s + AUDIO_N_SAMPLES, padded.length)), k * AUDIO_N_SAMPLES);
    }
    const out = await run(win, n);
    for (const key of ["note", "onset", "contour"] as const) {
      const dst = res[key];
      const bins = dst.cols;
      const src = out[key];
      for (let k = 0; k < n; k++) {
        for (let f = 0; f < keep; f++) {
          const row = (b0 + k) * keep + f;
          if (row >= total) break;
          const from = (k * ANNOT_N_FRAMES + half + f) * bins;
          dst.data.set(src.subarray(from, from + bins), row * bins);
        }
      }
    }
  }
  return res;
}

/** basic_pitch.note_creation.model_frames_to_time: frame index -> seconds (windows shift the grid). */
export function frameTimes(n: number): Float64Array {
  const t = new Float64Array(n);
  const windowOffset = (HOP / SR) * (ANNOT_N_FRAMES - AUDIO_N_SAMPLES / HOP) + 0.0018;
  for (let i = 0; i < n; i++) t[i] = (i * HOP) / SR - windowOffset * Math.floor(i / ANNOT_N_FRAMES);
  return t;
}
