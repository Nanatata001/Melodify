import "./style.css";
import "./inspector.css";
import "./print.css";
import * as api from "./api";
import { Editor, type EditOp } from "./editor";
import type { TranscriptionResult } from "./events";
import { download, renderDoc, renderPrint, safeFilename, toDocx, toText, type ExportDoc } from "./export";
import { makeCorrectionBundle } from "./correction-export";
import { renderGoogleSignIn, signOutGoogle } from "./auth";
import { renderInspector } from "./inspector";
import { mapSheet, type Sheet } from "./notemapper/mapper";
import { mod12 } from "./notemapper/pitch";
import { openStrings } from "./notemapper/positions";
import { PROFILES } from "./notemapper/profile";
import { partVisible, splitVoices, type VoiceView } from "./notemapper/voices";
import { isLegatoUnsure, isUnsure, markPlaying, needsReview, noteFlag, type PosMode } from "./sheetview";
import { renderTabSheet, setScorePlayhead } from "./tabsheet";
import { clampLatency, defaultLatencyMs, lastOnsetAt, LATENCY_STEP_MS, soundingIndex, soundingTimeMs } from "./timing";
import { saveLatencyMs, storedLatencyMs } from "./settings";
import { Timeline } from "./timeline";
import { MAX_SEGMENT_S, Overview, peaksOf } from "./waveform";
import { selectedSegmentWav } from "./segmentwav";
import { mountYoutubePanel } from "./youtube-panel";
import * as local from "./localstore";
import { initApp } from "./app";
import { icon, type IconName } from "./icons";
import { createManualScore, type ManualScoreOptions } from "./manual-score";
import { createProjectsApi } from "./projects-api";
import { mountProjectsPanel } from "./projects-panel";
import { mountShareView } from "./share-view";
import type { ProjectSection, SectionSnapshotInput } from "./projects-api";
import {
  applyPlaybackSpeed,
  loopFromSectionSeconds,
  loopToSectionSeconds,
  normalizePracticeState,
  type PracticeState,
} from "./practice-state";
import { offlineQueue, type PendingJob } from "./offline-queue";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const audio = $<HTMLAudioElement>("audio");
const overview = new Overview($<HTMLCanvasElement>("overview"));
const timeline = new Timeline($<HTMLCanvasElement>("timeline"));
const editor = new Editor();

const state = {
  file: null as File | null,
  sha: null as string | null,
  filename: "",
  buffer: null as AudioBuffer | null,
  segmentFile: null as File | null,
  jobId: null as number | null,
  localId: null as number | null, // job saved on this device (IndexedDB)
  manual: false,
  manualOptions: null as ReturnType<typeof createManualScore> | null,
  result: null as TranscriptionResult | null,
  segStart: 0,
  segEnd: 30,
  offset: 0,
  sheet: null as Sheet | null,
  stopAt: null as number | null,
  projectSection: null as { projectId: string; section: ProjectSection } | null,
  projectSequence: [] as ProjectSection[],
  projectSectionDirty: false,
};

function markProjectDirty() {
  if (!state.projectSection) return;
  state.projectSectionDirty = true;
  const save = $<HTMLButtonElement>("saveProjectSection");
  save.hidden = false;
  save.disabled = false;
  $("saveInfo").textContent = "มีการแก้ไขท่อนที่ยังไม่บันทึก";
}

function clearProjectSection() {
  state.projectSection = null;
  state.projectSequence = [];
  state.projectSectionDirty = false;
  $("sectionNav").hidden = true;
  const save = $<HTMLButtonElement>("saveProjectSection");
  save.hidden = true;
  save.disabled = true;
}

// ------------------------------------------------------------ controls

const instrumentSel = $<HTMLSelectElement>("instrument");
const laiSel = $<HTMLSelectElement>("lai");
const tuningSel = $<HTMLSelectElement>("tuning");
const consentAudio = $<HTMLInputElement>("consentAudio");
const consentStoreAudio = $<HTMLInputElement>("consentStoreAudio");
const CONSENT_VERSION = "melodify-pilot-2026-11-26-v1";

function updateSubmitAvailability() {
  const canSendOrQueue = api.hasIdToken() || (typeof navigator !== "undefined" && navigator.onLine === false);
  $<HTMLButtonElement>("go").disabled = !state.buffer || !canSendOrQueue || !consentAudio.checked;
}

consentAudio.addEventListener("change", updateSubmitAvailability);

function remember(key: string, value: string) {
  try {
    localStorage.setItem(`melodify.${key}`, value);
  } catch {
    /* storage unavailable */
  }
}
function recall(key: string): string | null {
  try {
    return localStorage.getItem(`melodify.${key}`);
  } catch {
    return null;
  }
}

function fillSelect(sel: HTMLSelectElement, entries: [string, string][], value?: string | null) {
  sel.replaceChildren(...entries.map(([v, label]) => new Option(label, v)));
  if (value && entries.some(([v]) => v === value)) sel.value = value;
}

function fillInstrument() {
  fillSelect(
    instrumentSel,
    Object.values(PROFILES).map((p) => [p.id, p.name_th]),
    recall("instrument") ?? "phin",
  );
  fillLai();
}

function fillLai(lai?: string | null) {
  const p = PROFILES[instrumentSel.value];
  fillSelect(laiSel, Object.entries(p.lai).map(([k, v]) => [k, v.name_th]), lai ?? recall(`lai.${p.id}`) ?? p.default_lai);
  fillTuning();
}

function fillTuning(tuning?: string | null) {
  const p = PROFILES[instrumentSel.value];
  fillSelect(tuningSel, Object.entries(p.tunings).map(([k, v]) => [k, v.name_th]), tuning ?? p.lai[laiSel.value].tuning);
}

/** Big tap targets mirroring a (hidden) select: one button per option, aria-pressed on the chosen one. */
function segmented(sel: HTMLSelectElement, box: HTMLElement) {
  box.replaceChildren(
    ...[...sel.options].map((o) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = o.text;
      b.setAttribute("aria-pressed", String(o.value === sel.value));
      b.onclick = () => {
        if (sel.value === o.value) return;
        sel.value = o.value;
        sel.dispatchEvent(new Event("change"));
      };
      return b;
    }),
  );
}
function syncChips() {
  segmented(instrumentSel, $("instChips"));
  segmented(laiSel, $("laiChips"));
}

instrumentSel.onchange = () => {
  markProjectDirty();
  remember("instrument", instrumentSel.value);
  fillLai();
  syncChips();
  rerender();
};
laiSel.onchange = () => {
  markProjectDirty();
  remember(`lai.${instrumentSel.value}`, laiSel.value);
  fillTuning();
  syncChips();
  rerender();
};
tuningSel.onchange = () => { markProjectDirty(); rerender(); };

function status(msg: string, kind: "" | "err" | "ok" = "") {
  const el = $("status");
  el.textContent = msg;
  el.className = kind;
}

// ------------------------------------------------------------ loading audio

let audioCtx: AudioContext | null = null;
const ctx = () => (audioCtx ??= new AudioContext());

async function decode(data: ArrayBuffer): Promise<AudioBuffer | null> {
  try {
    return await ctx().decodeAudioData(data);
  } catch {
    return null;
  }
}

async function loadFile(file: File) {
  if (!(await flushSave())) return; // keep the previous job's edits
  clearProjectSection();
  state.file = file;
  state.manual = false;
  state.manualOptions = null;
  state.segmentFile = null;
  state.sha = null;
  state.filename = file.name;
  state.jobId = null;
  state.localId = null;
  $("fileName").textContent = `ไฟล์: ${file.name}`;
  setTitle(file.name);
  audio.src = URL.createObjectURL(file);
  status("กำลังอ่านไฟล์…");
  state.buffer = await decode(await file.arrayBuffer());
  $("segBox").hidden = !state.buffer;
  if (state.buffer) {
    overview.setBuffer(state.buffer, 0);
    $("segLabel").textContent = `ช่วง ${state.segStart.toFixed(1)}–${state.segEnd.toFixed(1)} วินาที (${(state.segEnd - state.segStart).toFixed(1)} วินาที)`;
    status(state.buffer.duration > MAX_SEGMENT_S
      ? `เพลงยาวเกิน ${MAX_SEGMENT_S / 60} นาที เลือกไว้ ${MAX_SEGMENT_S / 60} นาทีแรก ลากบนรูปคลื่นเพื่อย้ายหรือย่อช่วง แล้วเข้าสู่ระบบและยินยอมก่อนส่ง`
      : "เลือกไว้ทั้งเพลง ลากบนรูปคลื่นถ้าอยากถอดแค่บางช่วง (ช่วงสั้นเสร็จเร็วกว่า) แล้วเข้าสู่ระบบและยินยอมก่อนส่ง");
  } else {
    state.segStart = 0;
    state.segEnd = 30;
    status("เบราว์เซอร์อ่านเสียงไฟล์นี้ไม่ได้ จึงตัดและส่งเฉพาะช่วงที่เลือกไม่ได้ ลองแปลงไฟล์เป็น WAV แล้วเลือกใหม่", "err");
  }
  updateSubmitAvailability();
  $<HTMLButtonElement>("playSeg").disabled = !state.buffer;
}

$<HTMLInputElement>("file").onchange = (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) loadFile(f);
};
const drop = $("drop");
drop.ondragover = (e) => {
  e.preventDefault();
  drop.classList.add("over");
};
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
};

overview.onSelect = (s, e) => {
  state.segStart = s;
  state.segEnd = e;
  $("segLabel").textContent = `ช่วง ${s.toFixed(1)}–${e.toFixed(1)} วินาที (${(e - s).toFixed(1)} วินาที)`;
};

// ------------------------------------------------------------ playback

function play(from: number, to: number) {
  if (!audio.src) return;
  audio.currentTime = from;
  state.stopAt = to;
  void audio.play();
  try { ctx(); } catch { /* no Web Audio: default latency stays 0 */ }
  showLatency(); // the browser's default latency is only known once audio runs
  requestAnimationFrame(tick);
}

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
let followRowMs = -1;
const practiceSpeed = $<HTMLSelectElement>("practiceSpeed");
const practiceLoop = $<HTMLInputElement>("practiceLoop");
const loopStart = $<HTMLInputElement>("loopStart");
const loopEnd = $<HTMLInputElement>("loopEnd");
function currentPracticeState(): PracticeState {
  return normalizePracticeState({
    speed: Number(practiceSpeed.value),
    loopStartRatio: Number(loopStart.value) / 100,
    loopEndRatio: Number(loopEnd.value) / 100,
    loopEnabled: practiceLoop.checked,
  });
}
function applyPracticeState(next: PracticeState) {
  const p = normalizePracticeState(next);
  practiceSpeed.value = String(p.speed);
  loopStart.value = String(p.loopStartRatio * 100);
  loopEnd.value = String(p.loopEndRatio * 100);
  practiceLoop.checked = p.loopEnabled;
  updatePractice();
}
let localPracticeTimer = 0;
function persistLocalPractice() {
  if (state.localId === null || state.projectSection) return;
  const id = state.localId;
  const practice = currentPracticeState();
  clearTimeout(localPracticeTimer);
  localPracticeTimer = window.setTimeout(() => {
    void local.getJob(id).then((job) => {
      if (!job) return;
      job.practice = practice;
      return local.putJob(job);
    }).catch(() => {});
  }, 300);
}
function loopBounds() {
  const duration = Math.max(0, state.segEnd - state.segStart);
  return [state.segStart + duration * Number(loopStart.value) / 100, state.segStart + duration * Number(loopEnd.value) / 100] as const;
}
function updatePractice(changed?: "start" | "end") {
  if (Number(loopStart.value) >= Number(loopEnd.value)) {
    if (changed === "start") loopStart.value = String(Math.max(0, Number(loopEnd.value) - 0.1));
    else {
      loopEnd.value = String(Math.min(100, Number(loopStart.value) + 0.1));
      if (Number(loopStart.value) >= Number(loopEnd.value)) loopStart.value = "99.9";
    }
  }
  const applied = applyPlaybackSpeed(audio as HTMLAudioElement & { webkitPreservesPitch?: boolean }, Number(practiceSpeed.value));
  practiceSpeed.value = String(applied);
  const [start, end] = loopBounds();
  $("loopLabel").textContent = `${(start - state.segStart).toFixed(1)}–${(end - state.segStart).toFixed(1)} วินาที`;
  timeline.setLoop((start - state.segStart) * 1000, (end - state.segStart) * 1000, practiceLoop.checked);
}
practiceSpeed.onchange = () => { markProjectDirty(); updatePractice(); persistLocalPractice(); };
practiceLoop.onchange = () => { markProjectDirty(); updatePractice(); persistLocalPractice(); };
loopStart.oninput = () => { markProjectDirty(); updatePractice("start"); persistLocalPractice(); };
loopEnd.oninput = () => { markProjectDirty(); updatePractice("end"); persistLocalPractice(); };
timeline.onLoopChange = (startMs, endMs) => {
  markProjectDirty();
  const durationMs = Math.max(1, (state.segEnd - state.segStart) * 1000);
  loopStart.value = String(100 * startMs / durationMs);
  loopEnd.value = String(100 * endMs / durationMs);
  practiceLoop.checked = true;
  updatePractice();
  persistLocalPractice();
};

function tick() {
  const t = audio.currentTime;
  if (practiceLoop.checked && state.stopAt === state.segEnd && t >= loopBounds()[1]) {
    audio.currentTime = loopBounds()[0];
  } else if (state.stopAt !== null && t >= state.stopAt) {
    audio.pause();
    state.stopAt = null;
  }
  const segMs = (state.segEnd - state.segStart) * 1000;
  const ms = Math.min(Math.max(0, (t - state.segStart) * 1000), segMs);
  const inSeg = !audio.paused && t >= state.segStart && t <= state.segEnd;
  // While playing, compare notes with the time actually heard (player time minus device latency).
  // The line jumps to the onset of the note being heard instead of gliding with the clock;
  // paused, it shows the exact position.
  const heardMs = audio.paused ? ms : Math.min(Math.max(0, soundingTimeMs(t, state.segStart, latencyMs(), audio.playbackRate)), segMs);
  const headMs = audio.paused ? ms : lastOnsetAt(editor.events, heardMs);
  overview.playhead = audio.paused ? null : state.segStart + headMs / 1000;
  overview.draw();
  timeline.setPlayhead(headMs);
  $("clock").textContent = `${fmt(ms / 1000)} / ${fmt(segMs / 1000)}`;
  $("play").classList.toggle("playing", !audio.paused);
  $("play").setAttribute("aria-label", audio.paused ? "เล่น" : "หยุด");
  const playing = inSeg ? soundingIndex(editor.events, heardMs) : -1;
  markPlaying($("sheet"), playing >= 0 ? playing : null);
  setScorePlayhead($("sheet"), headMs);
  if (inSeg) followScore(heardMs);
  if (!audio.paused) requestAnimationFrame(tick);
}

// Per-device latency between the player clock and what is heard (ms, step 10, saved on this device).
let latencyOverride: number | null = storedLatencyMs();
function latencyMs(): number {
  if (latencyOverride !== null) return latencyOverride;
  return defaultLatencyMs(audioCtx);
}
function showLatency() {
  const v = latencyMs();
  $("latencyVal").textContent = `${v > 0 ? "+" : ""}${v} ms`;
}
function setLatency(ms: number | null) {
  latencyOverride = ms === null ? null : clampLatency(ms);
  saveLatencyMs(latencyOverride);
  showLatency();
  if (audio.paused) tick();
}
$("latencyDown").onclick = () => setLatency(latencyMs() - LATENCY_STEP_MS);
$("latencyUp").onclick = () => setLatency(latencyMs() + LATENCY_STEP_MS);
$("latencyReset").onclick = () => setLatency(null);
showLatency();
/** Keep the row being played on screen (the page scrolls, the user can still scroll away). */
function followScore(ms: number) {
  const rows = [...$("sheet").querySelectorAll<SVGSVGElement>("svg.tabrow")];
  const row = rows.find((r) => ms >= Number(r.dataset.startMs ?? 0) && ms < Number(r.dataset.endMs ?? Infinity)) ?? null;
  if (!row || Number(row.dataset.startMs) === followRowMs) return;
  followRowMs = Number(row.dataset.startMs);
  const box = row.getBoundingClientRect();
  const bottom = innerHeight - ($("transport").offsetHeight + ($("dock").hidden ? 0 : $("dock").offsetHeight));
  if (box.top < 70 || box.bottom > bottom) {
    row.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
}

/** Play from the playhead (or the start of the segment) to its end. */
function togglePlay() {
  if (!audio.paused) return audio.pause();
  const t = audio.currentTime;
  const [start, end] = practiceLoop.checked ? loopBounds() : [state.segStart, state.segEnd];
  const from = t >= start && t < end - 0.05 ? t : start;
  play(from, state.segEnd);
}
audio.addEventListener("pause", () => requestAnimationFrame(tick));
audio.addEventListener("ended", () => {
  if (practiceLoop.checked && state.stopAt === state.segEnd) {
    audio.currentTime = loopBounds()[0];
    void audio.play().then(() => requestAnimationFrame(tick));
  }
});

$("playSeg").onclick = () => (audio.paused ? play(state.segStart, state.segEnd) : audio.pause());
$("play").onclick = togglePlay;
timeline.onSeek = (ms) => {
  audio.currentTime = state.segStart + ms / 1000;
  followRowMs = -1;
  if (audio.paused) {
    tick();
    followScore(ms);
  }
};
$("zoomIn").onclick = () => timeline.zoomIn();
$("zoomOut").onclick = () => timeline.zoomOut();

function playNote(i: number) {
  const e = editor.events[i];
  if (e) play(state.segStart + e.start_ms / 1000, state.segStart + Math.max(e.end_ms, e.start_ms + 250) / 1000);
}

/** Short plucked tone so the user hears the new pitch after pressing ↑/↓. */
function pluck(midi: number) {
  const c = ctx();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "triangle";
  o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
  g.gain.setValueAtTime(0.25, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.5);
  o.connect(g).connect(c.destination);
  o.start();
  o.stop(c.currentTime + 0.5);
}

// ------------------------------------------------------------ transcribe

const separationSel = $<HTMLSelectElement>("separation");

let offlineFlushing = false;
async function renderOfflineQueue() {
  const box = $("offlineQueueBox");
  const msg = $("offlineQueueMsg");
  const list = $("offlineQueueList");
  const items = await offlineQueue.list().catch(() => [] as PendingJob[]);
  box.hidden = items.length === 0;
  if (!items.length) return;
  msg.textContent = navigator.onLine
    ? `มีงานรอส่ง ${items.length} รายการ${api.hasIdToken() ? " · จะส่งให้อัตโนมัติเมื่อเซิร์ฟเวอร์พร้อม" : " · เข้าสู่ระบบ Google เพื่อส่งงานที่รอ"}`
    : `ออฟไลน์อยู่ · มีงานรอส่ง ${items.length} รายการ (จะส่งให้เองเมื่อกลับมาออนไลน์)`;
  list.replaceChildren();
  for (const item of items) {
    const li = document.createElement("li");
    const info = document.createElement("span");
    const errText = item.lastError ? ` · ล่าสุด: ${item.lastError}` : "";
    info.textContent = `${item.filename} (${item.duration.toFixed(1)} วิ)${errText}`;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ghost small";
    del.textContent = "ยกเลิก";
    del.onclick = () => {
      void offlineQueue.remove(item.id).then(() => renderOfflineQueue());
    };
    li.append(info, del);
    list.appendChild(li);
  }
}

async function flushOfflineQueue() {
  if (offlineFlushing || !navigator.onLine || !api.hasIdToken()) {
    await renderOfflineQueue();
    return;
  }
  const items = await offlineQueue.list().catch(() => [] as PendingJob[]);
  if (!items.length) {
    await renderOfflineQueue();
    return;
  }
  offlineFlushing = true;
  try {
    const summary = await offlineQueue.flush({
      isOnline: () => navigator.onLine,
      hasAuth: () => api.hasIdToken(),
      submit: async (job) => {
        const file = new File([job.wavBlob], `${job.filename}.segment.wav`, { type: job.wavBlob.type || "audio/wav" });
        const res = await api.transcribe({
          file,
          filename: job.filename,
          start: 0,
          end: job.duration,
          instrument: job.instrument,
          lai: job.lai,
          tuning: job.tuning,
          separation: job.separation,
          consentAudio: job.consentAudio,
          consentStoreAudio: job.consentStoreAudio,
          consentVersion: job.consentVersion,
          consentAt: job.consentAt,
        });
        status(`ส่งงานที่รอค้าง “${job.filename}” เสร็จแล้ว (เปิดดูได้ใน “งานของฉัน” #${res.job_id})`, "ok");
      },
      onError: (_job, _err, transient) => {
        if (transient) status("เซิร์ฟเวอร์ปิดอยู่ งานจะส่งให้เองเมื่อกลับมา");
      },
    });
    if (summary.sent > 0 && summary.remaining === 0) {
      status(`ส่งงานที่ค้างทั้งหมด ${summary.sent} รายการเรียบร้อยแล้ว · เปิดดูได้ใน “งานของฉัน”`, "ok");
    }
  } finally {
    offlineFlushing = false;
    await renderOfflineQueue();
  }
}

$("retryOfflineQueue").addEventListener("click", () => void flushOfflineQueue());
window.addEventListener("online", () => {
  updateSubmitAvailability();
  void flushOfflineQueue();
});
window.addEventListener("offline", () => {
  updateSubmitAvailability();
  void renderOfflineQueue();
});

$("go").onclick = async () => {
  const go = $<HTMLButtonElement>("go");
  go.disabled = true;
  if (!(await flushSave())) { go.disabled = false; updateSubmitAvailability(); return; }
  clearProjectSection();
  const separation = separationSel.value;
  status("กำลังส่งงานเข้าคิว…");
  let uploadFile: File | null = null;
  let uploadDuration = 0;
  const consentAt = new Date().toISOString();
  try {
    if (!consentAudio.checked) throw new Error("กรุณายินยอมให้ส่งเสียงไปถอดก่อน");
    if (!state.buffer) throw new Error("ต้องอ่านเสียงทั้งไฟล์ในเบราว์เซอร์ได้ก่อน จึงจะตัดเฉพาะช่วงที่เลือกส่งไปเซิร์ฟเวอร์ได้");
    uploadFile = selectedSegmentWav(state.buffer, state.segStart, state.segEnd, state.filename);
    uploadDuration = (uploadFile.size - 44) / 2 / state.buffer.sampleRate;
    if (!navigator.onLine) {
      await offlineQueue.enqueue({
        filename: state.filename,
        wavBlob: uploadFile,
        duration: uploadDuration,
        instrument: instrumentSel.value,
        lai: laiSel.value,
        tuning: tuningSel.value,
        separation,
        consentAudio: consentAudio.checked,
        consentStoreAudio: consentStoreAudio.checked,
        consentVersion: CONSENT_VERSION,
        consentAt,
      });
      await renderOfflineQueue();
      status("เซิร์ฟเวอร์ปิดอยู่ งานจะส่งให้เองเมื่อกลับมา");
      return;
    }
    if (!api.hasIdToken()) throw new Error("กรุณาเข้าสู่ระบบด้วย Google ก่อนส่งเสียง");
    const r = await api.transcribe({
      file: uploadFile,
      filename: state.filename,
      start: 0,
      end: uploadDuration,
      instrument: instrumentSel.value,
      lai: laiSel.value,
      tuning: tuningSel.value,
      separation,
      consentAudio: consentAudio.checked,
      consentStoreAudio: consentStoreAudio.checked,
      consentVersion: CONSENT_VERSION,
      consentAt,
    }, (q) => {
      if (q.status === "queued") {
        const eta = q.eta_s == null ? "" : ` · รอประมาณ ${Math.max(1, Math.ceil(q.eta_s / 60))} นาที`;
        status(`อยู่ในคิว${q.position ? ` ลำดับ ${q.position}` : ""}${eta}`);
      } else if (q.status === "running") {
        const eta = q.eta_s == null ? "" : ` · เหลือประมาณ ${Math.ceil(q.eta_s)} วินาที`;
        status(`${q.step_th || "กำลังประมวลผล"}${eta}`);
      }
    });
    state.sha = r.sha;
    state.segmentFile = uploadFile;
    state.jobId = r.job_id;
    state.localId = null;
    showResult(r.result);
    status(`ถอดเสร็จแล้ว${r.cached ? " (ใช้ผลเดิมที่เคยถอด)" : ""} · ${r.result.events.length} โน้ต`, "ok");
  } catch (e) {
    if (uploadFile && api.isServerUnavailableError(e)) {
      await offlineQueue.enqueue({
        filename: state.filename,
        wavBlob: uploadFile,
        duration: uploadDuration,
        instrument: instrumentSel.value,
        lai: laiSel.value,
        tuning: tuningSel.value,
        separation,
        consentAudio: consentAudio.checked,
        consentStoreAudio: consentStoreAudio.checked,
        consentVersion: CONSENT_VERSION,
        consentAt,
        lastError: (e as Error).message,
      }).catch(() => {});
      await renderOfflineQueue();
      status("เซิร์ฟเวอร์ปิดอยู่ งานจะส่งให้เองเมื่อกลับมา");
    } else {
      status(`ถอดไม่สำเร็จ: ${(e as Error).message}`, "err");
    }
  } finally {
    updateSubmitAvailability();
  }
};

let persistedEditOps: EditOp[] = [];
function showResult(result: TranscriptionResult, edited?: TranscriptionResult["events"], priorOps: EditOp[] = []) {
  practiceLoop.checked = false;
  loopStart.value = "0";
  loopEnd.value = "100";
  updatePractice();
  state.result = result;
  $("manualNoteForm").hidden = !state.manual;
  persistedEditOps = priorOps.map((op) => ({ ...op }));
  $<HTMLButtonElement>("exportCorrection").disabled = !state.segmentFile && !state.buffer;
  state.offset = 0;
  $("offVal").textContent = "0";
  $<HTMLInputElement>("bpm").value = result.estimated_bpm ? String(Math.round(result.estimated_bpm)) : "";
  $<HTMLInputElement>("free").checked = !result.estimated_bpm;
  closeNote(false); // previous job was flushed before switching
  savedEdits = 0;
  editor.load(result.events, edited);
  showView("score");
  timeline.fit();
  audio.currentTime = state.segStart;
  tick();
  const t = result.timings_ms;
  const cents = t.tuning_cents ? ` · สายเพี้ยนไป ${t.tuning_cents > 0 ? "+" : ""}${t.tuning_cents} cents (ปรับให้แล้ว)` : "";
  $("meta").textContent = `ความเร็วที่ตรวจได้: ${result.estimated_bpm ? `${Math.round(result.estimated_bpm)} ♩/นาที` : "จับไม่ได้"}${cents}`;
  $("saveInfo").textContent = edited ? "เปิดฉบับที่แก้ไว้" : "";
}

// ------------------------------------------------------------ manual score creation

$("createManual").addEventListener("click", async () => {
  if (!(await flushSave())) return;
  clearProjectSection();
  const opts: ManualScoreOptions = {
    bpm: Number($<HTMLInputElement>("manualBpm").value),
    beatsPerBar: Number($<HTMLInputElement>("manualBeats").value),
    bars: Number($<HTMLInputElement>("manualBars").value),
  };
  const score = createManualScore(opts);
  state.manual = true;
  state.manualOptions = score;
  state.file = null;
  state.sha = null;
  state.buffer = null;
  state.segmentFile = null;
  state.jobId = null;
  state.filename = $<HTMLInputElement>("manualTitle").value.trim() || "แผ่นโน้ตใหม่";
  state.segStart = 0;
  state.segEnd = score.bars * score.beatsPerBar * 60 / score.bpm;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  $("segBox").hidden = true;
  $("fileName").textContent = state.filename;
  setTitle(state.filename);
  const result: TranscriptionResult = {
    events: score.events,
    instrument: instrumentSel.value,
    estimated_bpm: score.bpm,
    detected_root_midi: null,
    timings_ms: {},
  };
  const job: local.LocalJob = {
    created: new Date().toISOString(), filename: state.filename, audioKey: "", start_s: 0,
    end_s: state.segEnd, instrument: instrumentSel.value, lai: laiSel.value, tuning: tuningSel.value,
    result, edited: { events: [], meta: { ...score, events: undefined }, saved: new Date().toISOString(), edit_ops: [] },
    manual: { bpm: score.bpm, beatsPerBar: score.beatsPerBar, subdivision: score.subdivision, bars: score.bars },
  };
  state.localId = await local.addJob(job);
  showResult(result, []);
  status("สร้างแผ่นโน้ตเปล่าแล้ว · เพิ่มโน้ตด้วยเวลาและความยาวเป็นจังหวะ แล้วแตะโน้ตเพื่อแก้", "ok");
});

$<HTMLFormElement>("manualNoteForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.manual || !state.manualOptions) return;
  const beat = Number($<HTMLInputElement>("manualTime").value);
  const midi = Number($<HTMLInputElement>("manualPitch").value);
  const duration = Number($<HTMLInputElement>("manualDuration").value);
  if (!Number.isFinite(beat) || beat < 0 || !Number.isFinite(midi) || midi < 21 || midi > 108 || !Number.isFinite(duration) || duration <= 0) {
    status("กรุณาตรวจเวลา เสียง MIDI (21–108) และความยาว", "err");
    return;
  }
  editor.insertAtBeat(beat, midi, duration, state.manualOptions);
  if (!state.projectSection) await flushSave();
  status(state.projectSection
    ? `เพิ่มโน้ต MIDI ${Math.round(midi)} ที่จังหวะ ${beat} · กด “บันทึกท่อน” เพื่อเก็บ`
    : `เพิ่มโน้ต MIDI ${Math.round(midi)} ที่จังหวะ ${beat}`, state.projectSection ? "" : "ok");
});

// ------------------------------------------------------------ views: home (choose sound) and score page

type View = "home" | "score";
let view: View = "home";
function showView(v: View, push = true) {
  if (v === "score" && !state.result) v = "home";
  if (v === view) return;
  view = v;
  document.body.dataset.view = v;
  $("scorePage").hidden = v !== "score";
  $("transport").hidden = v !== "score";
  if (v === "home") {
    closeNote();
    audio.pause();
  }
  if (push) history.pushState({ view: v }, "", v === "score" ? "#score" : location.pathname + location.search);
  scrollTo({ top: 0 });
  if (v === "score") requestAnimationFrame(() => rerender());
}
addEventListener("popstate", () => {
  const next = location.hash === "#score" ? "score" : "home";
  if (view === "score" && next === "home" && state.projectSectionDirty) {
    history.pushState({ view: "score" }, "", "#score");
    $("saveInfo").textContent = "ท่อนมีการแก้ไขที่ยังไม่บันทึก กด “บันทึกท่อน” ก่อนออก";
    return;
  }
  showView(next, false);
});
$("backBtn").onclick = async () => {
  if (!(await flushSave())) return;
  if (history.state?.view === "score") history.back();
  else showView("home");
};
if (location.hash === "#score") history.replaceState(null, "", location.pathname + location.search);

/** Bars per row from the space available: about 300 px per bar (phone 1, tablet 2, desktop 3-4). */
function layoutFor(width: number) {
  const barsPerRow = Math.max(1, Math.min(4, Math.floor(width / 300)));
  return { barsPerRow, notesPerRow: Math.max(6, Math.floor((width - 60) / 46)) };
}

let lastLayout = "";
function renderScore(sheet: Sheet, p: (typeof PROFILES)[string]) {
  const root = $("sheet");
  const width = Math.max(280, Math.round(root.clientWidth || 343));
  const { barsPerRow, notesPerRow } = layoutFor(width);
  lastLayout = `${width}:${barsPerRow}`;
  root.classList.add("tabdoc", "score");
  const rows = renderTabSheet(sheet, {
    strings: openStrings(p, sheet.tuning).length,
    staff: posSel.value !== "none",
    selected: editor.selected,
    barsPerRow,
    notesPerRow,
    viewWidth: width,
    firstRowLabel: p.id === "phin" ? "พิณ" : "Guitar",
  });
  const body = document.createElement("div");
  body.className = "tabrows";
  body.append(...rows);
  root.replaceChildren(body);
  if (audio.src) setScorePlayhead(root, Math.max(0, (audio.currentTime - state.segStart) * 1000));
}
// Re-layout when the width changes enough to change the bars per row (rotation, resizing).
new ResizeObserver(() => {
  if (view !== "score" || !state.sheet) return;
  const w = Math.max(280, Math.round($("sheet").clientWidth));
  if (`${w}:${layoutFor(w).barsPerRow}` !== lastLayout) rerender();
}).observe($("sheet"));

function scoreMetaLine(sheet: Sheet, p: (typeof PROFILES)[string]) {
  const t = p.tunings[sheet.tuning];
  const tempo = sheet.bpm ? `♩ = ${sheet.bpm}` : "FREE TIME";
  return [p.id === "phin" ? "PHIN · 3 STRINGS" : "GUITAR · 6 STRINGS", tempo, t?.strings.join(" ")].filter(Boolean).join(" · ");
}

/** Waveform of the transcribed segment for the timeline (cached per segment). */
let peaksKey = "";
let peaksCache: Float32Array | undefined;
function segmentPeaks(): Float32Array | undefined {
  if (!state.buffer) return undefined;
  const key = `${state.segStart}:${state.segEnd}:${state.buffer.length}`;
  if (key !== peaksKey) {
    peaksKey = key;
    const raw = peaksOf(state.buffer, state.segStart, state.segEnd, 800);
    const max = raw.reduce((m, v) => Math.max(m, v), 0) || 1;
    peaksCache = raw.map((v) => v / max);
  }
  return peaksCache;
}

// ------------------------------------------------------------ render

const posSel = $<HTMLSelectElement>("posMode");
posSel.value = recall("view") === "none" ? "none" : "doc";
/** "doc" is the document-style view; it shows positions as a tab staff. */
const posMode = () => (posSel.value === "doc" ? "tab" : posSel.value) as PosMode;
let lastSelected: number | null = null;

// Two-guitar high/low split: off by default, guitar only, view-only (nothing is saved to the server).
const voiceSplit = $<HTMLInputElement>("voiceSplit");
const voiceView = $<HTMLSelectElement>("voiceView");
function syncVoiceControls() {
  const guitar = instrumentSel.value === "guitar";
  $("voiceGroup").hidden = !guitar;
  voiceView.hidden = !(guitar && voiceSplit.checked);
}
voiceSplit.onchange = () => { syncVoiceControls(); rerender(); };
voiceView.onchange = () => rerender();
instrumentSel.addEventListener("change", syncVoiceControls);
syncVoiceControls();

/** Hide notes of the other voice from bars/lines while keeping note indexes stable for editing. */
function hideOtherVoice(sheet: Sheet, parts: (number | null | undefined)[], view: VoiceView): Sheet {
  if (view === "both") return sheet;
  const keep = (i: number) => partVisible(parts[i], view);
  return {
    ...sheet,
    bars: sheet.bars && sheet.bars.map((b) => ({ ...b, cells: b.cells.map((c) => ({ ...c, notes: c.notes.filter(keep) })) })),
    lines: sheet.lines && sheet.lines.map((l) => l.filter(keep)).filter((l) => l.length),
  };
}

function rerender() {
  if (!state.result) return;
  const p = PROFILES[instrumentSel.value];
  const bpm = Number($<HTMLInputElement>("bpm").value) || null;
  const auto = p.lai[laiSel.value]?.do == null;
  const voiced = p.id === "guitar" && voiceSplit.checked;
  const mapped = voiced ? splitVoices(editor.events) : editor.events;
  const mappedSheet = mapSheet(mapped, {
    profile: p,
    lai: laiSel.value,
    tuning: tuningSel.value,
    offset: state.offset,
    doPc: auto && state.result.detected_root_midi != null ? mod12(state.result.detected_root_midi) : undefined,
    bpm: $<HTMLInputElement>("free").checked ? null : bpm,
  });
  const view = voiced ? (voiceView.value as VoiceView) : "both";
  state.sheet = hideOtherVoice(
    mappedSheet,
    [...mapped].sort((x, y) => x.start_ms - y.start_ms || x.midi_pitch - y.midi_pitch).map((e) => e.part),
    view,
  );
  const sheet = state.sheet;
  renderScore(sheet, p);
  const segMs = (state.segEnd - state.segStart) * 1000;
  timeline.setData({
    durationMs: segMs,
    notes: sheet.notes.map((n) => ({ startMs: n.start_ms, endMs: n.end_ms, midi: n.midi, flag: noteFlag(n) })),
    barStartsMs: (sheet.bars ?? []).map((b) => b.startMs),
    peaks: segmentPeaks(),
  });
  updatePractice();
  timeline.setSelected(editor.selected);
  $("scoreTitle").textContent = titleInput.value.trim() || state.filename.replace(/\.[^.]+$/, "") || "แผ่นโน้ต";
  $("scoreMeta").textContent = scoreMetaLine(sheet, p);
  const sel = editor.selected !== null ? sheet.notes[editor.selected] : null;
  renderInspector(
    $("inspector"),
    sel && {
      note: sel,
      hint: editor.events[sel.index]?.string_hint ?? null,
      total: sheet.notes.length,
      sheet,
      profile: p,
      tuning: sheet.tuning,
      act: { ...inspectorActions, close: () => closeNote() },
    },
  );
  renderReview(sheet);
  const edits = savedEdits + editor.ops.length;
  $("selInfo").textContent = edits ? `แก้แล้ว ${edits} ครั้ง` : "";
  $<HTMLButtonElement>("undo").disabled = !editor.canUndo;
  $<HTMLButtonElement>("redo").disabled = !editor.canRedo;
  if (editor.selected !== lastSelected) {
    lastSelected = editor.selected;
    if (editor.selected !== null) revealSelected();
  }
}

/** Counts of notes to double-check, with a jump button. */
function renderReview(sheet: Sheet) {
  const el = $("review");
  const unsure = sheet.notes.filter(isUnsure).length;
  const legatoUnsure = sheet.notes.filter(isLegatoUnsure).length;
  const off = sheet.notes.filter((n) => !n.inScale).length;
  el.replaceChildren();
  const chip = (cls: string, mark: IconName | null, text: string) => {
    const s = document.createElement("span");
    s.className = `flag ${cls}`;
    if (mark) s.appendChild(icon(mark));
    s.append(text);
    return s;
  };
  if (!unsure && !legatoUnsure && !off) {
    el.appendChild(chip("ok", "check", "ไม่มีโน้ตที่ต้องตรวจ"));
    return;
  }
  if (unsure) el.appendChild(chip("unsure", "alert", `ไม่แน่ใจ ${unsure} ตัว`));
  if (legatoUnsure) el.appendChild(chip("unsure", "alert", `เทคนิค h/p ควรตรวจ ${legatoUnsure} ตัว`));
  if (off) el.appendChild(chip("offscale", null, `นอกบันไดเสียง ${off} ตัว`));
  const b = document.createElement("button");
  b.className = "ghost small";
  b.type = "button";
  b.textContent = "ตรวจทีละตัว";
  b.title = "ไปโน้ตที่ควรตรวจตัวถัดไป (N)";
  b.onclick = () => nextReview();
  el.appendChild(b);
}

function nextReview() {
  const notes = state.sheet?.notes;
  if (!notes?.length) return;
  const from = editor.selected ?? -1;
  for (let k = 1; k <= notes.length; k++) {
    const i = (from + k) % notes.length;
    if (needsReview(notes[i])) {
      openNote(i);
      return;
    }
  }
}

const inspectorActions = {
  pitch(midi: number) {
    editor.setPitch(midi);
    pluck(midi);
  },
  position(stringNo: number, midi: number) {
    editor.setPosition(stringNo, midi);
    pluck(midi);
  },
  string: (s: number | null) => editor.setString(s),
  tag: (t: TranscriptionResult["events"][number]["legato_marker"]) => editor.setTag(t),
  nudge: (ms: number) => editor.nudge(ms),
  remove: () => editor.remove(),
  play: () => editor.selected !== null && playNote(editor.selected),
  step: (d: number) => {
    editor.step(d);
    if (editor.selected !== null) playNote(editor.selected);
  },
  insertAfter() {
    const i = editor.selected;
    if (i === null) return;
    const e = editor.events[i];
    const next = editor.events[i + 1];
    // halfway to the next note (or 1/4 s later), same pitch; the user then picks the right name
    const at = next ? e.start_ms + Math.max(40, (next.start_ms - e.start_ms) / 2) : e.start_ms + 250;
    const dur = next ? Math.max(60, next.start_ms - at) : 200;
    editor.insert(at, e.midi_pitch, dur);
    pluck(e.midi_pitch);
  },
};

editor.onChange = () => {
  rerender();
  if (editor.dirty) {
    if (state.projectSection) markProjectDirty();
    scheduleSave();
  }
};
for (const id of ["bpm", "free"]) $(id).addEventListener("input", rerender);
for (const id of ["bpm", "free"]) $(id).addEventListener("input", markProjectDirty);
posSel.onchange = () => {
  remember("view", posSel.value);
  rerender();
};
$("undo").onclick = () => editor.undo();
$("redo").onclick = () => editor.redo();
$("keysBtn").onclick = () => $<HTMLDialogElement>("keys").showModal();

// ------------------------------------------------------------ tap a note: the editor sheet slides up from the bottom

function openNote(i: number) {
  editor.select(i);
  playNote(i);
  const dock = $("dock");
  if (dock.hidden) {
    dock.hidden = false;
    document.body.classList.add("noteopen");
  }
  revealSelected();
}
/** Keep the edited note's row visible between the title bar and the note sheet. */
function revealSelected() {
  requestAnimationFrame(() => {
    const row = $("sheet").querySelector(".n.sel")?.closest("svg");
    if (!row) return;
    const top = $("scorePage").querySelector(".scorebar")!.getBoundingClientRect().bottom + 8;
    const bottom = $("dock").hidden ? innerHeight - $("transport").offsetHeight : $("dock").getBoundingClientRect().top - 8;
    const box = row.getBoundingClientRect();
    if (box.top < top || box.bottom > bottom) scrollBy({ top: box.top - top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}
function closeNote(flush = true) {
  $("dock").hidden = true;
  document.body.classList.remove("noteopen");
  if (editor.selected !== null) editor.select(null);
  if (flush) void flushSave();
}
$("doneBtn").onclick = () => closeNote();

// Edits save themselves: on this device after a short pause, on the PC server when leaving edit mode.
let saveTimer = 0;
let savedEdits = 0; // edits already saved for this job (editor.ops holds only unsaved ones)
function scheduleSave() {
  if (state.projectSection) {
    markProjectDirty();
    return;
  }
  clearTimeout(saveTimer);
  $("saveInfo").textContent = "กำลังบันทึก…";
  saveTimer = window.setTimeout(() => void flushSave(), state.localId !== null ? 600 : 4000);
}
async function flushSave(): Promise<boolean> {
  clearTimeout(saveTimer);
  if (!state.result) return true;
  if (state.projectSection && state.projectSectionDirty) {
    $("saveInfo").textContent = "ท่อนมีการแก้ไขที่ยังไม่บันทึก กด “บันทึกท่อน” ก่อนออก";
    return false;
  }
  if (!editor.dirty) return true;
  const info = $("saveInfo");
  const opsBeingSaved = editor.ops.map((op) => ({ ...op }));
  try {
    if (state.localId !== null) {
      const job = await local.getJob(state.localId);
      if (!job) throw new Error("ไม่พบงานนี้ในเครื่องแล้ว");
      job.edited = {
        events: editor.events,
        meta: sheetMeta(),
        saved: new Date().toISOString(),
        edit_ops: [...(job.edited?.edit_ops ?? []), ...opsBeingSaved],
      };
      await local.putJob(job);
    } else if (state.jobId !== null) {
      await api.saveCorrection(state.jobId, {
        raw_events: editor.raw,
        edited_events: editor.events,
        edit_ops: editor.ops,
        all_edit_ops: [...persistedEditOps, ...opsBeingSaved],
        meta: sheetMeta(),
        seconds_spent: editor.secondsSpent(),
      });
    } else {
      info.textContent = "งานนี้ยังไม่ได้เก็บไว้ ส่งออกเป็นไฟล์เพื่อเก็บผลที่แก้";
      return false;
    }
    persistedEditOps.push(...opsBeingSaved);
    savedEdits += opsBeingSaved.length;
    editor.markSaved();
    info.textContent = `บันทึกแล้ว · แก้ ${savedEdits} ครั้ง`;
    return true;
  } catch (e) {
    info.textContent = `บันทึกไม่สำเร็จ: ${(e as Error).message}`;
    return false;
  }
}
addEventListener("pagehide", () => void flushSave());

// Team-only tools (answer keys for the eval set) stay out of students' way.
$("devTools").hidden = new URLSearchParams(location.search).get("dev") !== "1";

// Export and adjust panels close after a choice.
for (const id of ["exportPdf", "exportDocx", "exportTxt"]) $(id).addEventListener("click", () => $("exportPop").hidePopover());
$("offDown").onclick = () => {
  markProjectDirty();
  state.offset--;
  $("offVal").textContent = String(state.offset);
  rerender();
};
$("offUp").onclick = () => {
  markProjectDirty();
  state.offset++;
  $("offVal").textContent = String(state.offset);
  rerender();
};

$("sheet").addEventListener("click", (e) => {
  const n = (e.target as HTMLElement).closest<HTMLElement>(".n");
  if (!n || n.dataset.i === undefined) return;
  openNote(Number(n.dataset.i));
});
$("sheet").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const n = (e.target as HTMLElement).closest<HTMLElement>(".n");
  if (!n || n.dataset.i === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  openNote(Number(n.dataset.i));
});

// ------------------------------------------------------------ keyboard editing

document.addEventListener("keydown", (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || !state.result || view !== "score") return;
  if (document.querySelector("dialog[open], [popover]:popover-open") || e.altKey) return;
  const k = e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  if (k === " ") {
    e.preventDefault();
    togglePlay();
    return;
  }
  let handled = true;
  if (ctrl && (k === "z" || k === "Z") && !e.shiftKey) editor.undo();
  else if (ctrl && (k === "y" || ((k === "z" || k === "Z") && e.shiftKey))) editor.redo();
  else if (ctrl) handled = false; // leave Ctrl+P, Ctrl+C, ... to the browser
  else if (k === "?") $<HTMLDialogElement>("keys").showModal();
  else if (k === "Escape") editor.selected === null ? showView("home") : closeNote();
  else if (k === "n" || k === "N") nextReview();
  else if (k === "ArrowLeft") editor.selected === null ? openNote(0) : inspectorActions.step(-1);
  else if (k === "ArrowRight") editor.selected === null ? openNote(0) : inspectorActions.step(1);
  else if (k === "ArrowUp" || k === "ArrowDown") {
    editor.shiftPitch((k === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1));
    if (editor.selected !== null) pluck(editor.events[editor.selected].midi_pitch);
  } else if (k === "Delete" || k === "Backspace") editor.remove();
  else if (k === "h" || k === "H") editor.toggleTag("h");
  else if (k === "p" || k === "P") editor.toggleTag("p");
  else if (k === "[") editor.nudge(-20);
  else if (k === "]") editor.nudge(20);
  else if (/^[0-6]$/.test(k)) editor.setString(k === "0" ? null : Number(k));
  else if (k === "Enter" && editor.selected !== null) playNote(editor.selected);
  else handled = false;
  if (handled) e.preventDefault();
});

// ------------------------------------------------------------ save / use as truth

function sheetMeta() {
  return {
    instrument: instrumentSel.value,
    lai: laiSel.value,
    tuning: tuningSel.value,
    offset: state.offset,
    bpm: Number($<HTMLInputElement>("bpm").value) || null,
    free_time: $<HTMLInputElement>("free").checked,
    do_midi: state.sheet?.doMidi,
  };
}

$("truth").onclick = async () => {
  if (!state.sheet) return;
  if (state.jobId === null) return status("ใช้เป็นเฉลยได้เฉพาะผลที่ถอดที่คอม", "err");
  const split = $<HTMLSelectElement>("truthSplit").value;
  if (split === "test" && !confirm("คลิปในชุด test ห้ามใช้จูน และห้ามย้ายกลับ ยืนยันไหม?")) return;
  try {
    await flushSave();
    const r = await api.useAsTruth(state.jobId, {
      events: editor.events,
      tonic_midi: state.sheet.doMidi,
      split,
      name: $<HTMLInputElement>("truthName").value.trim() || `${instrumentSel.value}-job${state.jobId}`,
    });
    status(`เพิ่มเป็นเฉลย ${r.clip_id} ในชุด ${r.split} แล้ว (eval/truth/${r.clip_id}.json)`, "ok");
  } catch (e) {
    status(`เพิ่มเฉลยไม่สำเร็จ: ${(e as Error).message}`, "err");
  }
};

$("exportCorrection").onclick = async () => {
  if (!state.result) return status("ยังไม่มีผลถอดสำหรับส่งออก", "err");
  try {
    await flushSave();
    const clip = state.segmentFile ?? (state.buffer ? selectedSegmentWav(state.buffer, state.segStart, state.segEnd, state.filename) : null);
    if (!clip) throw new Error("ไม่มีเสียงช่วงที่เลือกในหน่วยความจำ กรุณาเปิดไฟล์เต็มแล้วเลือกช่วงใหม่");
    const bundle = await makeCorrectionBundle(clip, {
      jobId: state.jobId,
      audioSha: state.sha,
      sourceFilename: state.filename,
      rawResult: state.result,
      editedEvents: editor.events.map((event) => ({ ...event })),
      editOps: [...persistedEditOps, ...editor.ops].map((op) => ({ ...op })),
      meta: sheetMeta(),
    });
    download(new Blob([JSON.stringify(bundle)], { type: "application/json;charset=utf-8" }), `${safeFilename(state.filename || "melodify")}-correction.json`);
    status("ไฟล์ JSON พร้อมส่งให้ทีมแล้ว (มีเสียงช่วงที่เลือกและข้อมูลการแก้)", "ok");
  } catch (e) {
    status(`ส่งออก JSON ไม่สำเร็จ: ${(e as Error).message}`, "err");
  }
};

// ------------------------------------------------------------ export

// ------------------------------------------------------------ theme (system by default; the button flips what you see)

const schemeMeta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyScheme(stored: string | null) {
  schemeMeta.content = stored ?? "light dark";
}
$("themeBtn").onclick = () => {
  const shown = schemeMeta.content === "light dark" ? (systemDark.matches ? "dark" : "light") : schemeMeta.content;
  const target = shown === "dark" ? "light" : "dark";
  const system = systemDark.matches ? "dark" : "light";
  const stored = target === system ? null : target; // back to the system setting instead of pinning it
  try {
    if (stored) localStorage.setItem("color-scheme", stored);
    else localStorage.removeItem("color-scheme");
  } catch {
    /* site data blocked: still switch for this page */
  }
  applyScheme(stored);
};
addEventListener("storage", (e) => {
  if (e.key === "color-scheme") applyScheme(e.newValue);
});

const titleInput = $<HTMLInputElement>("songTitle");
titleInput.addEventListener("input", markProjectDirty);
/** Default the song title to the file name (without extension) when a new file/job opens. */
function setTitle(filename: string) {
  titleInput.value = filename.replace(/\.[^.]+$/, "");
}

function exportDocFor(sheet: Sheet): ExportDoc {
  const p = PROFILES[instrumentSel.value];
  const t = p.tunings[sheet.tuning];
  return {
    title: titleInput.value.trim() || state.filename.replace(/\.[^.]+$/, "") || "Melodify",
    instrument: p.name_th,
    lai: p.lai[laiSel.value]?.name_th ?? laiSel.value,
    tuning: t?.name_th ?? sheet.tuning,
    tuningNotes: t?.strings,
    offset: state.offset,
    pos: posMode(),
    strings: openStrings(p, sheet.tuning).length,
    sheet,
  };
}

function exportDoc(): ExportDoc | null {
  rerender(); // make sure the sheet reflects the latest edits and settings
  return state.sheet ? exportDocFor(state.sheet) : null;
}

// Ctrl+P prints the sheet too, not the editor.
function printOptions() {
  const theme = $<HTMLInputElement>("pdfDark").checked ? "dark" : "light";
  remember("pdfTheme", theme);
  return { theme, thaiNotes: $<HTMLInputElement>("pdfThai").checked, barsPerRow: 4 } as const;
}
$<HTMLInputElement>(recall("pdfTheme") === "dark" ? "pdfDark" : "pdfLight").checked = true;

window.addEventListener("beforeprint", () => {
  const d = state.result && exportDoc();
  if (d) renderPrint($("printArea"), d, printOptions());
});

$("exportPdf").onclick = () => {
  const d = exportDoc();
  if (!d) return;
  renderPrint($("printArea"), d, printOptions());
  const pageTitle = document.title;
  document.title = safeFilename(d.title); // browsers use it as the default PDF file name
  window.addEventListener("afterprint", () => (document.title = pageTitle), { once: true });
  status("เลือกเครื่องพิมพ์ \"บันทึกเป็น PDF\" (Save as PDF) ในหน้าต่างพิมพ์", "ok");
  window.print();
};

$("exportDocx").onclick = async () => {
  const d = exportDoc();
  if (!d) return;
  const b = $<HTMLButtonElement>("exportDocx");
  b.disabled = true;
  status("กำลังสร้างไฟล์ Word…");
  try {
    download(await toDocx(d), `${safeFilename(d.title)}.docx`);
    status(`ส่งออก ${safeFilename(d.title)}.docx แล้ว`, "ok");
  } catch (e) {
    status(`ส่งออก Word ไม่สำเร็จ: ${(e as Error).message}`, "err");
  } finally {
    b.disabled = false;
  }
};

$("exportTxt").onclick = () => {
  const d = exportDoc();
  if (!d) return;
  download(new Blob(["﻿" + toText(d)], { type: "text/plain;charset=utf-8" }), `${safeFilename(d.title)}.txt`);
  status(`ส่งออก ${safeFilename(d.title)}.txt แล้ว`, "ok");
};

// ------------------------------------------------------------ history

$("historyBtn").onclick = async () => {
  const list = $("jobList");
  list.replaceChildren();
  const heading = (text: string) => {
    const h = document.createElement("li");
    h.className = "jobhead";
    h.textContent = text;
    list.appendChild(h);
  };
  const localJobs = await local.listJobs().catch(() => [] as local.LocalJob[]);
  if (localJobs.length) heading("ในเครื่องนี้");
  for (const j of localJobs) {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "linklike";
    open.textContent = `${j.filename || "(ไม่มีชื่อ)"} · ${j.start_s.toFixed(1)}–${j.end_s.toFixed(1)} วิ · ${PROFILES[j.instrument]?.name_th ?? j.instrument} · ${new Date(j.created).toLocaleString("th-TH")}${j.edited ? " · แก้แล้ว" : ""}`;
    open.onclick = () => openLocalJob(j.id!);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ghost small";
    del.textContent = "ลบ";
    del.setAttribute("aria-label", `ลบงาน ${j.filename}`);
    del.onclick = async () => {
      if (!confirm(`ลบงาน "${j.filename}" ออกจากเครื่องนี้? กู้คืนไม่ได้`)) return;
      await local.deleteJob(j.id!);
      li.remove();
      if (state.localId === j.id) state.localId = null;
    };
    li.append(open, del);
    list.appendChild(li);
  }
  try {
    const jobs = await api.listJobs();
    if (jobs.length && localJobs.length) heading("บนคอม (เซิร์ฟเวอร์)");
    if (!jobs.length && !localJobs.length) list.textContent = "ยังไม่มีงาน";
    for (const j of jobs) {
      const li = document.createElement("li");
      const seg = `${j.start_s.toFixed(1)}–${j.end_s?.toFixed(1) ?? "จบ"} วิ`;
      const open = document.createElement("button");
      open.type = "button";
      open.className = "linklike";
      open.textContent = `#${j.id} · ${j.filename || "(ไม่มีชื่อ)"} · ${seg} · ${PROFILES[j.instrument]?.name_th ?? j.instrument} · ${j.created.replace("T", " ")}${j.edited ? " · แก้แล้ว" : ""}`;
      open.onclick = () => openJob(j.id);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "ghost small";
      remove.textContent = "ลบ";
      remove.setAttribute("aria-label", `ลบงาน ${j.filename}`);
      remove.onclick = async () => {
        if (!confirm(`ลบงาน "${j.filename}" และข้อมูลที่เก็บไว้? กู้คืนไม่ได้`)) return;
        try {
          await api.deleteJob(j.id);
          li.remove();
          if (state.jobId === j.id) {
            state.jobId = null;
            state.sha = null;
            $("saveInfo").textContent = "ลบงานออกจากประวัติแล้ว; การแก้ครั้งต่อไปจะอยู่ในไฟล์ส่งออก";
          }
        } catch (e) {
          status(`ลบงานไม่สำเร็จ: ${(e as Error).message}`, "err");
        }
      };
      li.append(open, remove);
      list.appendChild(li);
    }
  } catch (e) {
    // No server (e.g. on a phone): the device history above is all there is.
    if (!localJobs.length) list.textContent = `โหลดประวัติไม่ได้: ${(e as Error).message}`;
  }
  $("accountDanger").hidden = !api.hasIdToken();
  $<HTMLDialogElement>("history").showModal();
};

$("deleteAccountBtn").addEventListener("click", async () => {
  if (!api.hasIdToken()) return;
  if (!confirm("ยืนยันลบข้อมูลทั้งหมดของบัญชีคุณออกจากเซิร์ฟเวอร์ (งานทั้งหมด โปรเจกต์ ลิงก์แชร์ เสียงที่เก็บ และประวัติการแก้)? กู้คืนไม่ได้")) return;
  const btn = $<HTMLButtonElement>("deleteAccountBtn");
  btn.disabled = true;
  try {
    const res = await api.deleteAccount();
    $<HTMLDialogElement>("history").close();
    clearProjectSection();
    state.jobId = null;
    state.sha = null;
    signOut.click();
    if (res.ok) status(`ลบข้อมูลบัญชีทั้งหมดออกจากเซิร์ฟเวอร์แล้ว (${res.deleted_jobs ?? 0} งาน)`, "ok");
    else status("ออกจากระบบแล้ว และกำลังลบข้อมูลที่เหลือ ระบบจะลบต่อให้อัตโนมัติ", "ok");
  } catch (e) {
    status(`ลบข้อมูลบัญชีไม่สำเร็จ: ${(e as Error).message}`, "err");
  } finally {
    btn.disabled = false;
  }
});

async function openLocalJob(id: number) {
  $<HTMLDialogElement>("history").close();
  if (!(await flushSave())) return;
  clearProjectSection();
  status("กำลังเปิดงานเดิม…");
  try {
    const j = await local.getJob(id);
    if (!j) throw new Error("ไม่พบงานนี้ในเครื่อง");
    if (j.manual) {
      state.manual = true;
      state.manualOptions = createManualScore(j.manual);
      state.file = null;
      state.sha = null;
      state.buffer = null;
      state.segmentFile = null;
      state.jobId = null;
      state.localId = id;
      state.filename = j.filename;
      state.segStart = 0;
      state.segEnd = j.end_s;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      $("segBox").hidden = true;
      $("fileName").textContent = j.filename;
      setTitle(j.filename);
      instrumentSel.value = j.instrument;
      fillLai(j.lai);
      fillTuning(j.tuning);
      showResult(j.result, j.edited?.events ?? j.result.events, (j.edited?.edit_ops ?? []) as EditOp[]);
      $<HTMLInputElement>("manualBpm").value = String(j.manual.bpm);
      $<HTMLInputElement>("manualBeats").value = String(j.manual.beatsPerBar);
      $<HTMLInputElement>("manualBars").value = String(j.manual.bars);
      status(`เปิดแผ่นโน้ตที่แต่งเอง${j.edited ? " (ฉบับที่บันทึกแล้ว)" : ""}`, "ok");
      return;
    }
    state.manual = false;
    state.manualOptions = null;
    const file = await local.loadAudio(j.audioKey);
    if (!file) throw new Error("ไฟล์เสียงของงานนี้หายไป");
    await loadFile(file);
    state.localId = id;
    if (state.buffer) overview.setBuffer(state.buffer, j.start_s, j.end_s);
    state.segStart = j.start_s;
    state.segEnd = j.end_s;
    instrumentSel.value = j.instrument;
    fillLai(j.lai);
    fillTuning(j.tuning);
    showResult(j.result, j.edited?.events, (j.edited?.edit_ops ?? []) as EditOp[]);
    if (j.practice) applyPracticeState(j.practice);
    status(`เปิดงานในเครื่องนี้${j.edited ? " (ฉบับที่แก้แล้ว)" : ""}`, "ok");
  } catch (e) {
    status(`เปิดงานไม่ได้: ${(e as Error).message}`, "err");
  }
}

async function openJob(id: number) {
  $<HTMLDialogElement>("history").close();
  if (!(await flushSave())) return;
  clearProjectSection();
  status("กำลังเปิดงานเดิม…");
  try {
    const j = await api.getJob(id);
    if (!j.result) throw new Error("ผลถอดของงานนี้หายไป ถอดใหม่อีกครั้ง");
    state.file = null;
    state.sha = j.sha;
    state.filename = j.filename;
    state.jobId = j.id;
    state.localId = null;
    $("fileName").textContent = j.filename || "(ไม่มีชื่อ)";
    setTitle(j.filename || `งาน ${j.id}`);
    const clip = await api.loadAudio(j.sha);
    if (clip) {
      audio.src = URL.createObjectURL(clip);
      state.buffer = await decode(await clip.arrayBuffer());
      state.segmentFile = state.buffer
        ? selectedSegmentWav(state.buffer, j.start_s, j.end_s ?? state.buffer.duration, j.filename || "melodify")
        : null;
    } else {
      state.segmentFile = null;
      state.buffer = null;
      audio.removeAttribute("src");
      audio.load();
    }
    $("segBox").hidden = !state.buffer;
    if (state.buffer) overview.setBuffer(state.buffer, j.start_s, j.end_s ?? undefined);
    state.segStart = j.start_s;
    state.segEnd = j.end_s ?? state.segStart + 30;
    instrumentSel.value = j.instrument;
    fillLai(j.lai);
    if (j.tuning) fillTuning(j.tuning);
    showResult(j.result, j.edited?.events, (j.edited?.edit_ops ?? []) as EditOp[]);
    updateSubmitAvailability();
    $<HTMLButtonElement>("playSeg").disabled = !state.buffer;
    $<HTMLButtonElement>("exportCorrection").disabled = !state.segmentFile && !state.buffer;
    status(clip
      ? `เปิดงาน #${j.id}${j.edited ? " (ฉบับที่แก้แล้ว)" : ""}`
      : `เปิดงาน #${j.id}; เสียงถูกลบตามการตั้งค่าความยินยอม จึงฟังซ้ำหรือใช้เป็นเฉลยไม่ได้`);
  } catch (e) {
    status(`เปิดงานไม่ได้: ${(e as Error).message}`, "err");
  }
}

window.addEventListener("beforeunload", (e) => {
  if (editor.dirty || state.projectSectionDirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

fillInstrument();
syncChips();
initApp({ onRecorded: loadFile, status });
mountYoutubePanel($("youtubeReference"), {
  onPickFile: () => $<HTMLInputElement>("file").click(),
  onRecord: () => {
    const rec = $<HTMLButtonElement>("recordBtn");
    if (!rec.hidden) rec.click();
    else status("เบราว์เซอร์นี้ไม่รองรับการอัดเสียงผ่านไมค์", "err");
  },
});

const projectsApi = createProjectsApi(api.authorizedFetch);
async function captureEditorSnapshot(): Promise<Omit<SectionSnapshotInput, "name">> {
  if (!state.result) throw new Error("เปิดผลเพลงก่อนบันทึกท่อน");
  const duration = state.segEnd - state.segStart;
  if (duration <= 0 || duration > MAX_SEGMENT_S) throw new Error(`ท่อนที่บันทึกต้องยาวไม่เกิน ${MAX_SEGMENT_S / 60} นาที`);
  const practice = currentPracticeState();
  const { loop_start_s, loop_end_s } = loopToSectionSeconds(practice, duration);
  const section = state.projectSection?.section;
  // Uploaded server jobs contain only the trimmed segment WAV (0..duration),
  // so a new section linked to a server job uses 0..duration to match job_start..job_end.
  const trimmedToServerJob = !section && state.jobId !== null && Boolean(state.segmentFile);
  return {
    start_s: section?.start_s ?? (trimmedToServerJob ? 0 : state.segStart),
    end_s: section?.end_s ?? (trimmedToServerJob ? duration : state.segEnd),
    speed: practice.speed,
    loop_start_s,
    loop_end_s,
    job_id: section?.job_id ?? (state.jobId === null ? null : String(state.jobId)),
    content: {
      version: 1,
      result: state.result,
      edited_events: editor.events,
      edit_ops: [...persistedEditOps, ...editor.ops],
      instrument: instrumentSel.value,
      lai: laiSel.value,
      tuning: tuningSel.value,
      title: titleInput.value,
      bpm: $<HTMLInputElement>("bpm").value,
      free: $<HTMLInputElement>("free").checked,
      offset: state.offset,
      manual: state.manual,
      manualOptions: state.manualOptions,
    },
  };
}

const projectsPanel = mountProjectsPanel($("projectsPanel"), {
  api: projectsApi,
  captureSnapshot: captureEditorSnapshot,
  onOpenSection: (project, section) => { void openProjectSection(project.id, section, project.sections); },
});

async function openProjectSection(projectId: string, section: ProjectSection, sequence: ProjectSection[] = []) {
  if (!(await flushSave())) return;
  clearProjectSection();
  status("กำลังเปิดท่อนที่บันทึกไว้…");
  const content = section.content as {
    result?: TranscriptionResult;
    edited_events?: TranscriptionResult["events"];
    edit_ops?: EditOp[];
    instrument?: string;
    lai?: string;
    tuning?: string;
    title?: string;
    bpm?: string;
    free?: boolean;
    offset?: number;
    manual?: boolean;
    manualOptions?: ReturnType<typeof createManualScore> | null;
  };
  try {
    if (!content.result || !Array.isArray(content.edited_events)) throw new Error("ท่อนนี้ไม่มี snapshot ฉบับสมบูรณ์");
    let job: Awaited<ReturnType<typeof api.getJob>> | null = null;
    if (section.job_id) {
      try { job = await api.getJob(Number(section.job_id)); } catch { /* snapshot remains usable without history access */ }
    }
    state.file = null;
    state.sha = job?.sha ?? null;
    state.jobId = null; // Project edits belong to the snapshot, not its source job's correction history.
    state.localId = null;
    state.manual = Boolean(content.manual);
    state.manualOptions = content.manualOptions ?? null;
    state.filename = content.title || section.name;
    state.segStart = section.start_s;
    state.segEnd = section.end_s;
    $("fileName").textContent = state.filename;
    setTitle(state.filename);

    let clip: Blob | null = null;
    if (job) {
      try { clip = await api.loadAudio(job.sha); } catch { clip = null; }
    }
    if (clip) {
      audio.src = URL.createObjectURL(clip);
      state.buffer = await decode(await clip.arrayBuffer());
    } else {
      state.buffer = null;
      audio.removeAttribute("src");
      audio.load();
    }
    if (state.buffer && section.end_s > state.buffer.duration + 0.25) {
      state.segStart = 0;
      state.segEnd = Math.min(section.duration_s, state.buffer.duration);
    }
    const clipStart = Math.max(0, Math.min(state.segStart, state.buffer?.duration ?? 0));
    const clipEnd = Math.max(clipStart, Math.min(state.segEnd, state.buffer?.duration ?? 0));
    state.segmentFile = state.buffer && clipEnd > clipStart
      ? selectedSegmentWav(state.buffer, clipStart, clipEnd, state.filename || "melodify")
      : null;
    $("segBox").hidden = !state.buffer;
    if (state.buffer) overview.setBuffer(state.buffer, state.segStart, state.segEnd);
    instrumentSel.value = content.instrument ?? job?.instrument ?? content.result.instrument;
    fillLai(content.lai ?? job?.lai);
    if (content.tuning ?? job?.tuning) fillTuning(content.tuning ?? job?.tuning);
    showResult(content.result, content.edited_events, content.edit_ops ?? []);
    $<HTMLInputElement>("bpm").value = content.bpm ?? "";
    $<HTMLInputElement>("free").checked = Boolean(content.free);
    state.offset = Number(content.offset ?? 0);
    $("offVal").textContent = String(state.offset);
    const sectionDuration = Math.max(0.001, section.end_s - section.start_s);
    const loop = loopFromSectionSeconds(section.loop_start_s, section.loop_end_s, sectionDuration);
    applyPracticeState(normalizePracticeState({ speed: section.speed, ...loop }));
    rerender();
    state.projectSection = { projectId, section };
    state.projectSequence = sequence;
    state.projectSectionDirty = false;
    const nav = $("sectionNav");
    const index = sequence.findIndex((item) => item.id === section.id);
    nav.hidden = index < 0 || sequence.length < 2;
    $("sectionPosition").textContent = index >= 0 ? `ท่อน ${index + 1} / ${sequence.length} · ${section.name}` : section.name;
    $<HTMLButtonElement>("previousSection").disabled = index <= 0;
    $<HTMLButtonElement>("nextSection").disabled = index < 0 || index >= sequence.length - 1;
    const saveSection = $<HTMLButtonElement>("saveProjectSection");
    saveSection.hidden = false;
    saveSection.disabled = true;
    $("saveInfo").textContent = "เปิด snapshot แล้ว · แก้ไขได้และบันทึกกลับท่อนนี้ได้";
    updateSubmitAvailability();
    $<HTMLButtonElement>("playSeg").disabled = !state.buffer;
    $<HTMLButtonElement>("exportCorrection").disabled = true;
    status(state.buffer ? `เปิด snapshot “${section.name}”` : `เปิด snapshot “${section.name}”; เสียงต้นฉบับเข้าถึงไม่ได้ จึงเปิดเสียงไม่ได้`);
  } catch (error) {
    status(`เปิดท่อนไม่ได้: ${(error as Error).message}`, "err");
  }
}

async function moveProjectSection(delta: number) {
  const active = state.projectSection;
  if (!active) return;
  const index = state.projectSequence.findIndex((item) => item.id === active.section.id);
  const next = state.projectSequence[index + delta];
  if (!next) return;
  if (state.projectSectionDirty && !(await saveProjectSection())) return;
  await openProjectSection(active.projectId, next, state.projectSequence);
}
$<HTMLButtonElement>("previousSection").onclick = () => { void moveProjectSection(-1); };
$<HTMLButtonElement>("nextSection").onclick = () => { void moveProjectSection(1); };

async function saveProjectSection() {
  const active = state.projectSection;
  if (!active || !state.result) return false;
  const save = $<HTMLButtonElement>("saveProjectSection");
  save.disabled = true;
  $("saveInfo").textContent = "กำลังบันทึกท่อน…";
  try {
    const snapshot = await captureEditorSnapshot();
    const updated = await projectsApi.updateSection(active.projectId, active.section.id, {
      ...snapshot,
      name: active.section.name,
      start_s: active.section.start_s,
      end_s: active.section.end_s,
      job_id: active.section.job_id,
    });
    active.section = updated;
    state.projectSectionDirty = false;
    const savedOps = editor.ops.map((op) => ({ ...op }));
    persistedEditOps.push(...savedOps);
    savedEdits += savedOps.length;
    editor.markSaved();
    save.disabled = true;
    $("saveInfo").textContent = "บันทึก snapshot แล้ว";
    await projectsPanel.refresh();
    return true;
  } catch (error) {
    state.projectSectionDirty = true;
    save.disabled = false;
    $("saveInfo").textContent = `บันทึกท่อนไม่สำเร็จ: ${(error as Error).message}`;
    return false;
  }
}

$("saveProjectSection").addEventListener("click", () => void saveProjectSection());

let signedInEmail = "";
const googleSignIn = $("googleSignIn");
const authHint = $("authHint");
const authUser = $("authUser");
const signOut = $<HTMLButtonElement>("signOut");
const shareToken = new URLSearchParams(location.hash.slice(1)).get("share");
const shareMode = Boolean(shareToken && /^[A-Za-z0-9_-]{40,100}$/.test(shareToken));

signOut.onclick = () => {
  api.setIdToken(null);
  signOutGoogle();
  signedInEmail = "";
  consentAudio.checked = false;
  consentStoreAudio.checked = false;
  googleSignIn.hidden = false;
  authUser.hidden = true;
  signOut.hidden = true;
  authHint.textContent = "เข้าสู่ระบบ Google ก่อนใช้";
  authHint.hidden = false;
  updateSubmitAvailability();
  void renderOfflineQueue();
  status("ออกจากระบบแล้ว", "ok");
};

async function initRuntime() {
  const cfg = await api.loadRuntimeConfig();
  const googleClientId = cfg.googleClientId;
  if (googleClientId) {
    renderGoogleSignIn(googleClientId, googleSignIn, (token, profile) => {
      if (signedInEmail && signedInEmail !== profile.email) {
        consentAudio.checked = false;
        consentStoreAudio.checked = false;
      }
      signedInEmail = profile.email;
      api.setIdToken(token);
      googleSignIn.hidden = true;
      authHint.hidden = true;
      authUser.textContent = profile.name ? `${profile.name} · ${profile.email}` : profile.email;
      authUser.hidden = false;
      signOut.hidden = false;
      updateSubmitAvailability();
      if (!shareMode) {
        void projectsPanel.refresh();
        void flushOfflineQueue();
      }
      status(shareMode ? "เข้าสู่ระบบแล้ว กดคัดลอกบนหน้าลิงก์แชร์ได้เลย" : state.buffer ? "เข้าสู่ระบบแล้ว ตรวจ consent ก่อนส่งเสียง" : "เข้าสู่ระบบแล้ว เลือกไฟล์หรืออัดเสียงเพื่อเริ่ม");
    }).catch((e) => {
      authHint.textContent = (e as Error).message;
      status((e as Error).message, "err");
    });
  } else {
    googleSignIn.hidden = true;
    authHint.textContent = "ยังไม่ได้ตั้งค่า Google Client ID";
  }

  if (shareMode && shareToken) {
    const sharePage = $("sharePage");
    sharePage.hidden = false;
    const appMain = document.querySelector<HTMLElement>("body > main");
    if (appMain) appMain.hidden = true;
    $("printArea").hidden = true;
    audio.hidden = true;
    document.querySelectorAll<HTMLElement>(".appbar > :not(.brand):not(.auth-panel)").forEach((item) => { item.hidden = true; });
    mountShareView(sharePage, shareToken, {
      fetch: api.publicFetch,
      apiUrl: api.apiUrl,
      authenticate: async () => {
        const token = api.currentIdToken();
        if (!token) {
          $("authHint").textContent = "เข้าสู่ระบบ Google ด้านบน แล้วกดคัดลอกอีกครั้ง";
          $("authHint").hidden = false;
          return null;
        }
        return token;
      },
      onCopied: () => { void projectsPanel.refresh(); },
    });
  }

  if (cfg.feedbackUrl) {
    try {
      const parsed = new URL(cfg.feedbackUrl);
      if (parsed.protocol === "https:") {
        const feedback = $<HTMLAnchorElement>("feedbackLink");
        feedback.href = parsed.href;
        feedback.hidden = false;
      }
    } catch {
      /* An invalid feedback URL stays hidden. */
    }
  }

  if (!shareMode) {
    await renderOfflineQueue();
    void api.checkHealth().catch(() => {
      void offlineQueue.list().then((pending) => {
        if (pending.length) status("เซิร์ฟเวอร์ปิดอยู่ งานจะส่งให้เองเมื่อกลับมา");
      }).catch(() => {});
    });
  }
}

void initRuntime();

$("welcomeDone").addEventListener("click", () => remember("welcome.v1", "seen"));
if (!shareMode && recall("welcome.v1") !== "seen") $<HTMLDialogElement>("welcome").showModal();
updateSubmitAvailability();

// The note sheet sits right above the transport, whatever height the transport wraps to.
new ResizeObserver(() => document.documentElement.style.setProperty("--tp-h", `${$("transport").offsetHeight}px`)).observe($("transport"));
