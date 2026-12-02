import type { PitchContourEvent } from "./events";
import { mapSheet, type Sheet } from "./notemapper/mapper";
import { mod12 } from "./notemapper/pitch";
import { openStrings } from "./notemapper/positions";
import { PROFILES } from "./notemapper/profile";
import type { CopiedProject } from "./projects-api";
import { markPlaying } from "./sheetview";
import { soundingIndex } from "./timing";
import { renderTabSheet } from "./tabsheet";

export interface SharedSection {
  name: string;
  position: number;
  start_s: number;
  end_s: number;
  duration_s?: number;
  speed?: number;
  loop_start_s?: number | null;
  loop_end_s?: number | null;
  content?: {
    edited_events?: unknown;
    result?: { events?: unknown; capo?: number; detected_root_midi?: number | null; estimated_bpm?: number | null };
    events?: unknown;
    instrument?: string;
    lai?: string;
    tuning?: string;
    capo?: number;
    bpm?: number | string | null;
    free?: boolean;
    offset?: number;
    manual?: { beatsPerBar?: number; [key: string]: unknown };
    [key: string]: unknown;
  };
}
export interface SharedProject { name: string; sections: SharedSection[] }
export type ShareFetch = (path: string, init?: RequestInit) => Promise<Response>;
export interface ShareViewOptions {
  fetch?: ShareFetch;
  apiUrl?: (path: string) => string;
  /** Requests a Google ID token only when the visitor selects copy. */
  authenticate?: () => Promise<string | null>;
  onCopied?: (project: unknown) => void;
}

/** Select the editor snapshot when available, falling back to original transcription events. */
export function shareEvents(content: SharedSection["content"]): Array<Record<string, unknown>> {
  const edited = content?.edited_events;
  const original = content?.result && typeof content.result === "object" ? content.result.events : content?.events;
  const events = Array.isArray(edited) ? edited : original;
  return Array.isArray(events) ? events.filter((e): e is Record<string, unknown> => !!e && typeof e === "object") : [];
}

function buildSectionSheet(content: SharedSection["content"]): { sheet: Sheet; profileId: string } | null {
  const instrument = content?.instrument;
  const profile = instrument ? PROFILES[instrument] : undefined;
  const lai = content?.lai ?? (instrument === "guitar" ? "auto" : undefined);
  if (!profile || !lai || !profile.lai[lai]) return null;
  const events = shareEvents(content).filter((event) =>
    typeof event.midi_pitch === "number" && Number.isFinite(event.midi_pitch)
    && typeof event.start_ms === "number" && Number.isFinite(event.start_ms)
    && typeof event.end_ms === "number" && Number.isFinite(event.end_ms),
  ) as unknown as PitchContourEvent[];

  const tuning = typeof content?.tuning === "string" && profile.tunings[content.tuning] ? content.tuning : undefined;
  const offset = typeof content?.offset === "number" && Number.isFinite(content.offset) ? content.offset : 0;
  const result = content?.result && typeof content.result === "object" ? content.result : undefined;
  const autoDo = profile.lai[lai].do == null;
  const doPc = autoDo && typeof result?.detected_root_midi === "number" && Number.isFinite(result.detected_root_midi)
    ? mod12(result.detected_root_midi)
    : undefined;
  const rawBpm = content?.bpm !== undefined && content?.bpm !== null && content?.bpm !== ""
    ? Number(content.bpm)
    : result?.estimated_bpm;
  const bpm = content?.free === true ? null : (typeof rawBpm === "number" && Number.isFinite(rawBpm) && rawBpm > 0 ? rawBpm : null);
  const rawBeatsPerBar = content?.manual && typeof content.manual === "object"
    ? (content.manual as { beatsPerBar?: unknown }).beatsPerBar
    : undefined;
  const beatsPerBar = typeof rawBeatsPerBar === "number" && Number.isFinite(rawBeatsPerBar) && rawBeatsPerBar > 0
    ? rawBeatsPerBar
    : undefined;

  return {
    sheet: mapSheet(events, { profile, lai, tuning, capo: content?.capo ?? result?.capo, offset, doPc, bpm, beatsPerBar }),
    profileId: profile.id,
  };
}

/** Compact, readable note names for the guest view; malformed items are skipped. */
export function readableNotes(content: SharedSection["content"]): string[] {
  const built = buildSectionSheet(content);
  if (built) return built.sheet.notes.map((note) => note.text);
  return shareEvents(content)
    .filter((event) => typeof event.midi_pitch === "number" && Number.isFinite(event.midi_pitch))
    .map((event) => `MIDI ${Math.round(event.midi_pitch as number)}`);
}

function sectionDurationSec(section: SharedSection): number {
  const raw = section.duration_s ?? (section.end_s - section.start_s);
  return Math.max(0.01, Number.isFinite(raw) ? raw : 0.01);
}

/** Compute relative loop bounds in seconds (`0 .. durationSec`) from slider percentages. */
export function computeGuestLoopBounds(
  section: SharedSection,
  startPct: number,
  endPct: number,
): { startSec: number; endSec: number; durationSec: number } {
  const durationSec = sectionDurationSec(section);
  const sPct = Math.max(0, Math.min(100, Number.isFinite(startPct) ? startPct : 0));
  const ePct = Math.max(sPct, Math.min(100, Number.isFinite(endPct) ? endPct : 100));
  return {
    startSec: (durationSec * sPct) / 100,
    endSec: (durationSec * ePct) / 100,
    durationSec,
  };
}

/** Format the copy-to-account status message including audio copy summary. */
export function formatCopyStatus(result: unknown): string {
  const body = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
  const copied = typeof body.copied_audio_sections === "number" && Number.isFinite(body.copied_audio_sections)
    ? body.copied_audio_sections
    : 0;
  const skipped = typeof body.skipped_audio_sections === "number" && Number.isFinite(body.skipped_audio_sections)
    ? body.skipped_audio_sections
    : 0;
  if (copied > 0 && skipped === 0) {
    return `คัดลอกโปรเจกต์พร้อมเสียง ${copied} ท่อนไปยังบัญชีของคุณแล้ว`;
  }
  if (copied > 0 && skipped > 0) {
    return `คัดลอกโปรเจกต์แล้ว (ได้เสียง ${copied} ท่อน · ไม่มีเสียง/หมดอายุ ${skipped} ท่อน)`;
  }
  return "คัดลอก snapshot ไปยังบัญชีของคุณแล้ว · ไม่มีเสียงที่ยังไม่หมดอายุแนบมาด้วย";
}

function initialLoopPcts(section: SharedSection): { startPct: number; endPct: number } {
  const duration = sectionDurationSec(section);
  let startPct = section.loop_start_s != null && Number.isFinite(section.loop_start_s)
    ? Math.max(0, Math.min(100, (section.loop_start_s / duration) * 100))
    : 0;
  let endPct = section.loop_end_s != null && Number.isFinite(section.loop_end_s)
    ? Math.max(startPct, Math.min(100, (section.loop_end_s / duration) * 100))
    : 100;
  if (endPct <= startPct) {
    if (startPct >= 99.5) startPct = Math.max(0, endPct - 0.5);
    else endPct = Math.min(100, startPct + 0.5);
  }
  return { startPct, endPct };
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  return el;
}

function clampSpeed(value: number | undefined) {
  return Math.max(0.5, Math.min(1.25, Number.isFinite(value) ? value! : 1));
}

function applyPlaybackRate(audio: HTMLAudioElement, rate: number) {
  audio.playbackRate = rate;
  audio.preservesPitch = true;
  (audio as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
}

function renderSectionNotation(card: HTMLElement, section: SharedSection, audio: HTMLAudioElement): void {
  const built = buildSectionSheet(section.content);
  if (built && built.sheet.notes.length > 0 && typeof document.createElementNS === "function") {
    try {
      const profile = PROFILES[built.profileId];
      const rows = renderTabSheet(built.sheet, {
        strings: openStrings(profile, built.sheet.tuning).length,
        tabOnly: profile.id === "guitar",
        stringNames: profile.id === "guitar"
          ? profile.tunings[built.sheet.tuning]?.strings.map((name, index) => {
              const label = name.replace(/\d+$/, "");
              return index === 0 ? label.toLowerCase() : label;
            })
          : undefined,
        staff: true,
        barsPerRow: 2,
        viewWidth: 680,
        firstRowLabel: profile.id === "phin" ? "พิณ" : undefined,
      });
      const sheetBox = node("div");
      sheetBox.className = "sheet tabdoc score";
      const tabRowsBox = node("div");
      tabRowsBox.className = "tabrows";
      tabRowsBox.append(...rows);
      sheetBox.append(tabRowsBox);
      card.append(sheetBox);
      const syncPlaying = () => {
        if (audio.paused) {
          markPlaying(sheetBox, null);
          return;
        }
        const ms = audio.currentTime * 1000;
        const active = soundingIndex(built.sheet.notes, ms);
        markPlaying(sheetBox, active >= 0 ? built.sheet.notes[active].index : null);
      };
      audio.addEventListener("timeupdate", syncPlaying);
      audio.addEventListener("pause", syncPlaying);
      audio.addEventListener("ended", syncPlaying);
      return;
    } catch {
      // Fall back to compact text notation when SVG rendering is unavailable.
    }
  }
  const notes = readableNotes(section.content);
  const noteLine = node("p", notes.length ? `โน้ต: ${notes.join(" · ")}` : "แสดงโน้ตตาม MIDI เพราะไม่มีข้อมูลลายและระดับ ด ที่ใช้แปลง");
  card.append(noteLine);
}

/** Mount the unlisted, read-only guest view. Returns a cleanup function. */
export function mountShareView(root: HTMLElement, token: string, options: ShareViewOptions = {}): () => void {
  const request = options.fetch ?? ((path: string, init?: RequestInit) => fetch(options.apiUrl ? options.apiUrl(path) : path, init));
  let disposed = false;
  root.replaceChildren();
  const status = node("p", "กำลังโหลดลิงก์แชร์…");
  root.append(status);

  const render = async () => {
    try {
      const response = await request(`/api/share/${encodeURIComponent(token)}`);
      if (!response.ok) throw new Error(response.status === 404 ? "ลิงก์นี้ไม่มีอยู่ ถูกยกเลิก หรือหมดอายุแล้ว" : `โหลดข้อมูลไม่สำเร็จ (${response.status})`);
      const project = await response.json() as SharedProject;
      if (disposed) return;
      const page = node("main");
      const heading = node("h1", project.name || "เพลงที่แชร์");
      page.append(heading);
      status.setAttribute("role", "status");
      const copy = node("button", "คัดลอกไปยังบัญชีของฉัน");
      copy.type = "button";
      copy.onclick = async () => {
        if (!options.authenticate) { status.textContent = "ต้องเข้าสู่ระบบก่อนจึงจะคัดลอกได้"; return; }
        copy.disabled = true;
        try {
          const idToken = await options.authenticate();
          if (!idToken) { status.textContent = "เข้าสู่ระบบ Google ที่แถบด้านบน แล้วกดคัดลอกอีกครั้ง"; return; }
          const copied = await request(`/api/share/${encodeURIComponent(token)}/copy`, {
            method: "POST", headers: { Authorization: `Bearer ${idToken}` },
          });
          if (!copied.ok) throw new Error(copied.status === 401 ? "กรุณาเข้าสู่ระบบก่อนคัดลอก" : `คัดลอกไม่สำเร็จ (${copied.status})`);
          const result = await copied.json() as CopiedProject;
          options.onCopied?.(result);
          status.textContent = formatCopyStatus(result);
        } catch (error) { status.textContent = error instanceof Error ? error.message : "คัดลอกไม่สำเร็จ"; }
        finally { copy.disabled = false; }
      };
      page.append(copy);
      for (const section of project.sections ?? []) {
        const card = node("section");
        card.append(node("h2", section.name || `ท่อน ${section.position + 1}`));
        const audio = node("audio");
        audio.controls = true;
        audio.preload = "none";
        const shareAudioPath = `/api/share/${encodeURIComponent(token)}/sections/${encodeURIComponent(String(section.position))}/audio`;
        audio.src = options.apiUrl ? options.apiUrl(shareAudioPath) : shareAudioPath;
        const unavailable = node("p", "เสียงท่อนนี้ไม่พร้อมใช้งาน");
        unavailable.hidden = true;
        audio.addEventListener("error", () => { unavailable.hidden = false; });

        const speedLabel = node("label", "ความเร็ว ");
        const speed = node("input");
        speed.type = "range"; speed.min = "0.5"; speed.max = "1.25"; speed.step = "0.05";
        speed.value = String(clampSpeed(section.speed));
        speed.setAttribute("aria-label", "ความเร็วเสียง");
        const speedValue = node("span", `${Number(speed.value).toFixed(2)}×`);
        speed.oninput = () => {
          applyPlaybackRate(audio, Number(speed.value));
          speedValue.textContent = `${Number(speed.value).toFixed(2)}×`;
        };
        applyPlaybackRate(audio, Number(speed.value));
        speedLabel.append(speed, speedValue);

        const loopLabel = node("label", "วนซ้ำ ");
        const loop = node("input");
        loop.type = "checkbox";
        loop.checked = section.loop_start_s != null && section.loop_end_s != null;
        loopLabel.append(loop);

        const { startPct, endPct } = initialLoopPcts(section);
        const loopStart = node("input");
        loopStart.type = "range"; loopStart.min = "0"; loopStart.max = "100"; loopStart.step = "0.5";
        loopStart.value = String(startPct);
        loopStart.setAttribute("aria-label", "จุดเริ่มวนซ้ำ");

        const loopEnd = node("input");
        loopEnd.type = "range"; loopEnd.min = "0"; loopEnd.max = "100"; loopEnd.step = "0.5";
        loopEnd.value = String(endPct);
        loopEnd.setAttribute("aria-label", "จุดจบวนซ้ำ");

        const initBounds = computeGuestLoopBounds(section, startPct, endPct);
        const loopBoundsLabel = node("span", `${initBounds.startSec.toFixed(1)}–${initBounds.endSec.toFixed(1)} วิ`);
        const updateLoopBounds = (changed: "start" | "end") => {
          if (Number(loopStart.value) >= Number(loopEnd.value)) {
            if (changed === "start") loopStart.value = String(Math.max(0, Number(loopEnd.value) - 0.5));
            else {
              loopEnd.value = String(Math.min(100, Number(loopStart.value) + 0.5));
              if (Number(loopStart.value) >= Number(loopEnd.value)) loopStart.value = "99.5";
            }
          }
          const bounds = computeGuestLoopBounds(section, Number(loopStart.value), Number(loopEnd.value));
          loopBoundsLabel.textContent = `${bounds.startSec.toFixed(1)}–${bounds.endSec.toFixed(1)} วิ`;
        };
        loopStart.oninput = () => updateLoopBounds("start");
        loopEnd.oninput = () => updateLoopBounds("end");

        const loopControls = node("div");
        loopControls.className = "row";
        const loopStartLabel = node("label", "เริ่มวน ");
        loopStartLabel.append(loopStart);
        const loopEndLabel = node("label", "จบวน ");
        loopEndLabel.append(loopEnd);
        loopControls.append(loopLabel, loopStartLabel, loopEndLabel, loopBoundsLabel);

        card.append(audio, unavailable, speedLabel, loopControls);
        audio.addEventListener("timeupdate", () => {
          if (loop.checked) {
            const { startSec, endSec } = computeGuestLoopBounds(section, Number(loopStart.value), Number(loopEnd.value));
            if (endSec > startSec && audio.currentTime >= endSec) {
              audio.currentTime = startSec;
            }
          }
        });
        renderSectionNotation(card, section, audio);
        page.append(card);
      }
      status.textContent = "";
      page.append(status);
      root.replaceChildren(page);
    } catch (error) {
      if (!disposed) status.textContent = error instanceof Error ? error.message : "เปิดลิงก์แชร์ไม่ได้";
    }
  };
  void render();
  return () => { disposed = true; root.replaceChildren(); };
}
