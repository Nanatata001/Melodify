/** Correction editor state: notes, selection, undo/redo, and the log of edit operations (P5). */
import type { LegatoMarker, PitchContourEvent } from "./events";
import { manualNoteAtBeat, type ManualScoreOptions } from "./manual-score";

export interface EditOp {
  op: "pitch" | "delete" | "insert" | "tag" | "string" | "move" | "position";
  index: number;
  before?: unknown;
  after?: unknown;
  t: number; // ms since editing started
}

const byTime = (a: PitchContourEvent, b: PitchContourEvent) => a.start_ms - b.start_ms || a.midi_pitch - b.midi_pitch;

export class Editor {
  raw: PitchContourEvent[] = [];
  events: PitchContourEvent[] = [];
  selected: number | null = null;
  ops: EditOp[] = [];
  firstEditAt: number | null = null;
  private undoStack: PitchContourEvent[][] = [];
  private redoStack: PitchContourEvent[][] = [];
  private redoOps: EditOp[] = [];
  /** undo/redo changed the notes without a new op; the reverted state still has to be saved */
  private unsavedRevert = false;
  onChange: () => void = () => {};

  load(raw: PitchContourEvent[], edited?: PitchContourEvent[]) {
    this.raw = raw.map((e) => ({ ...e })).sort(byTime);
    this.events = (edited ?? raw).map((e) => ({ ...e })).sort(byTime);
    this.selected = null;
    this.ops = [];
    this.unsavedRevert = false;
    this.firstEditAt = null;
    this.undoStack = [];
    this.redoStack = [];
    this.onChange();
  }

  /** Start a score with no detected or imported notes. Manual inserts can follow immediately. */
  startManual() {
    this.load([]);
  }

  get dirty() {
    return this.ops.length > 0 || this.unsavedRevert;
  }

  /** After saving: the next save logs only new edits and time. */
  markSaved() {
    this.ops = [];
    this.redoOps = [];
    this.unsavedRevert = false;
    this.firstEditAt = null;
    this.onChange();
  }

  secondsSpent(): number | null {
    return this.firstEditAt === null ? null : (performance.now() - this.firstEditAt) / 1000;
  }

  private commit(op: Omit<EditOp, "t">, mutate: () => void) {
    if (this.firstEditAt === null) this.firstEditAt = performance.now();
    this.undoStack.push(this.events.map((e) => ({ ...e })));
    this.redoStack = [];
    this.redoOps = [];
    mutate();
    this.ops.push({ ...op, t: Math.round(performance.now() - this.firstEditAt) });
    this.onChange();
  }

  select(i: number | null) {
    this.selected = i === null || this.events.length === 0 ? null : Math.max(0, Math.min(this.events.length - 1, i));
    this.onChange();
  }

  step(delta: number) {
    if (!this.events.length) return;
    this.select(this.selected === null ? 0 : this.selected + delta);
  }

  shiftPitch(delta: number) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    const after = Math.max(21, Math.min(108, e.midi_pitch + delta));
    this.commit({ op: "pitch", index: i, before: e.midi_pitch, after }, () => {
      e.midi_pitch = after;
      e.confidence = 1;
      e.string_hint = null;
    });
  }

  /** Set an absolute pitch (inspector: note name / octave). Keeps a forced string so the hand stays put. */
  setPitch(midi: number) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    const after = Math.max(21, Math.min(108, Math.round(midi)));
    if (after === e.midi_pitch) return;
    this.commit({ op: "pitch", index: i, before: e.midi_pitch, after }, () => {
      e.midi_pitch = after;
      e.confidence = 1;
    });
  }

  /**
   * Put the note on a string at the pitch that string/fret plays (the caller maps fret -> MIDI
   * with the current tuning). One undo step changes both pitch and string.
   */
  setPosition(stringNo: number, midi: number) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    if (e.midi_pitch === midi && e.string_hint === stringNo) return;
    this.commit(
      { op: "position", index: i, before: { midi: e.midi_pitch, string: e.string_hint ?? null }, after: { midi, string: stringNo } },
      () => {
        e.midi_pitch = midi;
        e.string_hint = stringNo;
        e.confidence = 1;
      },
    );
  }

  /** Set (or clear with null) the legato tag. */
  setTag(tag: LegatoMarker) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    if (e.legato_marker === tag && (tag === null || e.legato_source === "user")) return;
    this.commit({ op: "tag", index: i, before: e.legato_marker, after: tag }, () => {
      e.legato_marker = tag;
      e.legato_source = tag ? "user" : null;
      e.legato_confidence = tag ? 1 : null;
    });
  }

  /** Confirm an AI-proposed legato tag on the selected note as user-verified. */
  confirmTag() {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    if (e.legato_marker !== null) this.setTag(e.legato_marker);
  }

  remove() {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    this.commit({ op: "delete", index: i, before: { ...e } }, () => {
      this.events.splice(i, 1);
      this.selected = this.events.length ? Math.min(i, this.events.length - 1) : null;
    });
  }

  insert(start_ms: number, midi: number, dur = 200) {
    const start = Math.max(0, Math.round(start_ms));
    const end = Math.max(start + 10, Math.round(start_ms + dur));
    const e: PitchContourEvent = { start_ms: start, end_ms: end, midi_pitch: Math.max(21, Math.min(108, Math.round(midi))), confidence: 1, legato_marker: null };
    this.commit({ op: "insert", index: -1, after: { ...e } }, () => {
      this.events.push(e);
      this.events.sort(byTime);
      this.selected = this.events.indexOf(e);
    });
  }

  /** Insert a note by musical beat, useful when composing without an audio timeline. */
  insertAtBeat(beat: number, midi: number, durationBeats: number, options: ManualScoreOptions = {}) {
    const note = manualNoteAtBeat(beat, midi, durationBeats, options);
    this.insert(note.start_ms, note.midi_pitch, note.end_ms - note.start_ms);
  }

  toggleTag(tag: Exclude<LegatoMarker, null>) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    const confirmOnly = e.legato_marker === tag && e.legato_source !== "user";
    const after: LegatoMarker = confirmOnly ? tag : e.legato_marker === tag ? null : tag;
    this.commit({ op: "tag", index: i, before: e.legato_marker, after }, () => {
      e.legato_marker = after;
      e.legato_source = after ? "user" : null;
      e.legato_confidence = after ? 1 : null;
    });
  }

  setString(stringNo: number | null) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    if ((e.string_hint ?? null) === stringNo) return;
    this.commit({ op: "string", index: i, before: e.string_hint ?? null, after: stringNo }, () => {
      e.string_hint = stringNo;
    });
  }

  nudge(deltaMs: number) {
    const i = this.selected;
    if (i === null) return;
    const e = this.events[i];
    this.commit({ op: "move", index: i, before: e.start_ms, after: e.start_ms + deltaMs }, () => {
      e.start_ms = Math.max(0, e.start_ms + deltaMs);
      e.end_ms = Math.max(e.start_ms + 10, e.end_ms + deltaMs);
      this.events.sort(byTime);
      this.selected = this.events.indexOf(e);
    });
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.events);
    this.events = prev;
    const op = this.ops.pop();
    if (op) this.redoOps.push(op);
    this.unsavedRevert = true;
    this.selected = this.selected === null ? null : Math.min(this.selected, this.events.length - 1);
    this.onChange();
  }

  redo() {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.events);
    this.events = next;
    const op = this.redoOps.pop();
    if (op) this.ops.push(op);
    this.unsavedRevert = true;
    this.onChange();
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
}
