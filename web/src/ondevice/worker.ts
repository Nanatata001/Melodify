/**
 * Transcribes off the main thread so the page stays responsive on a phone.
 * In: { y, sr, opts } (mono samples at any rate). Out: { step } progress, then { result } or { error }.
 */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url";
import mjsUrl from "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url";
import { resample } from "./dsp";
import { ortRunner, SR, type ModelRunner } from "./model";
import { transcribe, type TranscribeOptions } from "./pipeline";

ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl };
// Threads need a cross-origin-isolated page; use them only when available.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

// typed loosely so this file does not pull the webworker lib into the page's types
const post = (m: unknown) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);

let runner: Promise<ModelRunner> | null = null;
const getRunner = () => (runner ??= ortRunner(ort as never, new URL("/models/nmp.onnx", self.location.origin).href, { executionProviders: ["wasm"] }));

self.onmessage = async (e: MessageEvent<{ y: Float32Array; sr: number; opts: TranscribeOptions }>) => {
  const { y, sr, opts } = e.data;
  try {
    const t0 = performance.now();
    post({ step: "load" });
    const run = await getRunner();
    const loadMs = performance.now() - t0;
    const x = sr === SR ? y : resample(y, SR / sr);
    const result = await transcribe(x, run, { ...opts, onProgress: (step) => post({ step }) });
    result.timings_ms = { load_model: Math.round(loadMs), ...result.timings_ms };
    post({ result });
  } catch (err) {
    post({ error: (err as Error).message ?? String(err) });
  }
};
