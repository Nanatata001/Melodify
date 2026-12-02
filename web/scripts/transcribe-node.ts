/**
 * Run the on-device (TypeScript) pipeline in Node for the eval harness:
 *   npx tsx scripts/transcribe-node.ts <wav> '{"instrument":"phin","lai":"yai","config":{}}'
 * Prints a TranscriptionResult as JSON. 16-bit PCM WAV only; any sample rate (resampled to 22050).
 * Used by worker/melodify/systems/web.py.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-web";
import { resample } from "../src/ondevice/dsp";
import { ortRunner, SR } from "../src/ondevice/model";
import { transcribe } from "../src/ondevice/pipeline";

function readWav(path: string): { y: Float32Array; sr: number } {
  const b = readFileSync(path);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let off = 12;
  let sr = 0;
  let ch = 1;
  let bits = 16;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const size = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === "fmt ") {
      ch = b.readUInt16LE(body + 2);
      sr = b.readUInt32LE(body + 4);
      bits = b.readUInt16LE(body + 14);
    } else if (id === "data") {
      if (bits !== 16) throw new Error("only 16-bit PCM WAV");
      const frames = Math.floor(Math.min(size, b.length - body) / (2 * ch));
      const y = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) s += b.readInt16LE(body + 2 * (i * ch + c));
        y[i] = s / ch / 32768;
      }
      return { y, sr };
    }
    off = body + size + (size & 1);
  }
  throw new Error("no data chunk");
}

const [wav, hintsJson = "{}"] = process.argv.slice(2);
const hints = JSON.parse(hintsJson);
const { y: raw, sr } = readWav(wav);
const y = sr === SR ? raw : resample(raw, SR / sr);
const model = fileURLToPath(new URL("../public/models/nmp.onnx", import.meta.url));
ort.env.wasm.numThreads = 1;
const run = await ortRunner(ort, new Uint8Array(readFileSync(model)));
const res = await transcribe(y, run, hints);
process.stdout.write(JSON.stringify(res));
