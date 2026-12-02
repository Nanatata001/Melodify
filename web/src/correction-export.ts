import type { PitchContourEvent, TranscriptionResult } from "./events";
import type { EditOp } from "./editor";

export interface CorrectionBundleInput {
  jobId: number | null;
  audioSha: string | null;
  sourceFilename: string;
  rawResult: TranscriptionResult;
  editedEvents: PitchContourEvent[];
  editOps: EditOp[];
  meta: Record<string, unknown>;
}

async function base64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts: string[] = [];
  const size = 0x8000;
  for (let i = 0; i < bytes.length; i += size) parts.push(String.fromCharCode(...bytes.subarray(i, i + size)));
  return btoa(parts.join(""));
}

/** Bundle the actual selected WAV bytes with raw and edited data for offline handoff. */
export async function makeCorrectionBundle(clip: File, input: CorrectionBundleInput) {
  return {
    type: "MelodifyCorrectionExport",
    version: 1,
    exported_at: new Date().toISOString(),
    job_id: input.jobId,
    audio_sha: input.audioSha,
    source_filename: input.sourceFilename,
    audio_clip: {
      filename: clip.name,
      mime_type: clip.type || "audio/wav",
      encoding: "base64",
      data: await base64(clip),
    },
    raw_result: input.rawResult,
    edited_events: input.editedEvents,
    edit_ops: input.editOps,
    meta: input.meta,
  };
}
