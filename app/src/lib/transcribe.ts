/**
 * Transcription job for one section.
 *
 * With a server configured (lib/api.ts) the selected range goes to the home-PC worker queue
 * (POST /api/queue/jobs) and the result is converted to notes. Without one the app is in demo mode:
 * the same steps run on timers and the section is filled with demo notes.
 * Cancelling stops waiting; a job already in the server queue still finishes there.
 */
import { Platform } from 'react-native';

import { choosePhinLai, getApiBase, hasToken, isDemoMode, transcribe as submitJob, type PhinLai, type QueueStatus } from '@/lib/api';
import { needsCheck, parseBars, type Instrument } from '@/lib/music';
import { selectedRangeWav } from '@/lib/segment';
import { convertResult } from '@/lib/server-result';
import { fmtEta, estimateSec } from '@/components/source/source-utils';
import { getState, updateSection, type Draft, type Section } from '@/state/store';

export type StepKey = 'queued' | 'check' | 'separate' | 'transcribe' | 'arrange';

export const STEP_LABEL: Record<StepKey, string> = {
  queued: 'รอคิว',
  check: 'ตรวจเสียง',
  separate: 'แยกเสียง',
  transcribe: 'ถอดโน้ต',
  arrange: 'จัดโน้ต',
};

/** Steps shown for a job; separation is skipped when the user switched it off. */
export function stepsFor(separation: Draft['separation']): StepKey[] {
  return separation === 'off' ? ['queued', 'check', 'transcribe', 'arrange'] : ['queued', 'check', 'separate', 'transcribe', 'arrange'];
}

export type Progress = {
  step: StepKey;
  /** place in the queue while step is 'queued', otherwise null */
  queuePos: number | null;
  /** 0–1 across all steps */
  fraction: number;
  message: string;
};

export type PhinLaiSuggestion = { selected: PhinLai; suggested: PhinLai };
export type TranscribeResult = { noteCount: number; flagged: number; phinLai?: PhinLaiSuggestion };

export async function applyPhinLai(sectionId: string, lai: PhinLai, signal: AbortSignal): Promise<TranscribeResult> {
  const { sections, projects } = getState();
  const section = sections[sectionId];
  if (section?.serverJobId == null || projects[section.projectId]?.instrument !== 'phin' || section.state !== 'ok') {
    throw new Error('เปลี่ยนลายของท่อนนี้ไม่ได้แล้ว');
  }
  const result = await choosePhinLai(section.serverJobId, lai, signal);
  const current = getState().sections[sectionId];
  if (signal.aborted) throw abortError();
  if (current?.serverJobId !== section.serverJobId || current.state !== 'ok' || current.notes !== section.notes) {
    throw new Error('ท่อนนี้เปลี่ยนไปแล้ว กรุณาเปิดท่อนอีกครั้ง');
  }
  const c = convertResult(result, 'phin', lai, lai);
  updateSection(sectionId, { ...c, origNotes: c.notes.map((n) => ({ ...n })) });
  return { noteCount: c.notes.length, flagged: c.notes.filter(needsCheck).length };
}

const DEMO_BARS = [
  'ล, ด/ร(h) ม -',
  'ซ ม/ร ด ล,',
  'ด ร/ม(h) ซ ล',
  'ซ/ม ร? ด -',
  "ม ซ/ล(h?) ด' ล",
  'ซ ม/ซ ล(p) -',
  "ด'/ล ซ ฟ ม",
  'ร/ด ล,? ด -',
];

export const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
function abortError() {
  const e = new Error('cancelled');
  e.name = 'AbortError';
  return e;
}

function fillDemo(sectionId: string): TranscribeResult {
  const notes = parseBars(DEMO_BARS);
  updateSection(sectionId, { notes, origNotes: notes.map((n) => ({ ...n })), bars: 8, bpm: 72, state: 'ok' });
  return { noteCount: notes.length, flagged: notes.filter(needsCheck).length };
}

/**
 * Run the job for `sectionId`, reporting each step to `onStep`. Resolves with the note count when
 * the section has been filled; rejects with an AbortError when `signal` is aborted.
 */
export async function transcribeSection(
  sectionId: string,
  onStep: (p: Progress) => void,
  signal?: AbortSignal,
): Promise<TranscribeResult> {
  const s = getState();
  const sec = s.sections[sectionId];
  if (!sec) throw new Error('section not found');
  if (!isDemoMode()) return transcribeOnServer(sectionId, onStep, signal);
  const steps = stepsFor(s.draft.separation);
  const total = steps.length;
  const eta = estimateSec(Math.max(0, sec.b - sec.a));

  // Queue: count down from position 2.
  for (let pos = 2; pos >= 1; pos--) {
    onStep({ step: 'queued', queuePos: pos, fraction: 0, message: `อยู่ในคิวลำดับที่ ${pos} · ประมาณ ${fmtEta(eta)}` });
    await sleep(1100, signal);
  }
  const messages: Record<StepKey, string> = {
    queued: '',
    check: 'กำลังตรวจเสียงก่อนถอด',
    separate: 'กำลังแยกเสียงพิณ ใช้เวลานานขึ้นเล็กน้อย',
    transcribe: 'กำลังถอดโน้ต',
    arrange: 'กำลังจัดโน้ตเป็นห้อง',
  };
  for (let i = 1; i < total; i++) {
    onStep({ step: steps[i], queuePos: null, fraction: i / total, message: messages[steps[i]] });
    await sleep(1100, signal);
  }
  return fillDemo(sectionId);
}

const SEPARATION: Record<Draft['separation'], string> = { auto: 'auto', off: 'none', on: 'htdemucs_6s:guitar+other' };
const STEP_OF: Record<string, StepKey> = { queued: 'queued', decode: 'check', check: 'check', separate: 'separate', transcribe: 'transcribe', done: 'arrange' };

function mimeOf(name: string) {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', webm: 'audio/webm', caf: 'audio/x-caf', '3gp': 'audio/3gpp' };
  return map[ext] ?? 'application/octet-stream';
}

/** Phones upload the whole file with start/end (no native audio cutting); web uploads only the range. */
export const sendsWholeFile = Platform.OS !== 'web';

/** Fix the settings of a section the first time it is sent; a retry reuses them, not the current draft. */
function pinSettings(sectionId: string, draft: Draft): NonNullable<Section['pinned']> {
  const pinned = { capo: draft.instrument === 'guitar' ? draft.capo ?? 0 : 0, lai: draft.lai, tuning: draft.tuning, separation: draft.separation, fileName: draft.audio?.name ?? null };
  updateSection(sectionId, { pinned });
  return pinned;
}

async function transcribeOnServer(sectionId: string, onStep: (p: Progress) => void, signal?: AbortSignal): Promise<TranscribeResult> {
  const { sections, projects, draft } = getState();
  const sec = sections[sectionId];
  const project = projects[sec.projectId];
  if (!sec.audioUri) throw new Error('ท่อนนี้ไม่มีไฟล์เสียงให้ส่ง เลือกไฟล์หรืออัดเสียงใหม่');
  const instrument: Instrument = project?.instrument ?? draft.instrument;
  const pinned = sec.pinned ?? pinSettings(sectionId, draft);
  const steps = stepsFor(pinned.separation);
  const name = pinned.fileName ?? `${sec.name}.m4a`;

  onStep({ step: 'queued', queuePos: null, fraction: 0, message: `กำลังส่งเสียงไปที่ ${getApiBase().replace(/^https?:\/\//, '')}` });
  if (!hasToken()) throw new Error('กรุณาเข้าสู่ระบบที่หน้าบัญชีก่อนส่งเสียง');
  const cut = await selectedRangeWav(sec.audioUri, sec.a, sec.b);
  if (Platform.OS === 'web' && !cut) {
    throw new Error('เบราว์เซอร์นี้ตัดช่วงเสียงที่เลือกไม่ได้ ลองใช้เบราว์เซอร์อื่น');
  }
  const blobUri = cut ? URL.createObjectURL(cut.blob) : null;
  try {
    const res = await submitJob({
      uri: blobUri ?? sec.audioUri,
      name: cut ? `${name.replace(/\.[^.]+$/, '')}.wav` : name,
      mime: cut ? 'audio/wav' : mimeOf(name),
      start: cut ? 0 : sec.a,
      end: cut ? cut.duration : sec.b,
      instrument, lai: pinned.lai, tuning: pinned.tuning, capo: pinned.capo ?? 0,
      separation: SEPARATION[pinned.separation], storeAudio: sec.stored,
    }, (st: QueueStatus) => {
      const step = STEP_OF[st.step] ?? 'transcribe';
      const i = Math.max(0, steps.indexOf(step));
      const wait = st.eta_s ? ` · ประมาณ ${fmtEta(st.eta_s)}` : '';
      const message = st.status === 'queued'
        ? (st.position ? `อยู่ในคิวลำดับที่ ${st.position}${wait}` : `รอคิว${wait}`)
        : `กำลัง${st.step_th}${wait}`;
      onStep({ step, queuePos: st.status === 'queued' ? st.position : null, fraction: i / steps.length, message });
    }, signal);
    if (signal?.aborted || !getState().sections[sectionId]) throw abortError();
    const c = convertResult(res.result, instrument, pinned.lai, pinned.tuning, pinned.capo ?? 0);
    updateSection(sectionId, {
      notes: c.notes, origNotes: c.notes.map((n) => ({ ...n })), bpm: c.bpm, bars: c.bars, state: 'ok',
      doMidi: c.doMidi, tuningKey: c.tuningKey, capo: pinned.capo ?? 0, scale: c.scale, serverJobId: res.job_id, sha: res.sha,
      // beat 0 of the result is the start of the selected range in the original file
      audioStart: sec.a,
    });
    const suggested = res.suggested_phin_lai;
    const selected = pinned.lai;
    const phinLai: PhinLaiSuggestion | undefined = instrument === 'phin' && (selected === 'yai' || selected === 'noi')
      && (suggested === 'yai' || suggested === 'noi') && selected !== suggested ? { selected, suggested } : undefined;
    return { noteCount: c.notes.length, flagged: c.notes.filter(needsCheck).length, phinLai };
  } finally {
    if (blobUri) URL.revokeObjectURL(blobUri);
  }
}
