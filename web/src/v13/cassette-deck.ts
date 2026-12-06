/**
 * 3D cassette tape deck: press-and-hold countdown overlay, swipe left/right song
 * switching and multi-speed scrub cycling.
 *
 * Ported from `melody page v1.3/js/app.js` (§3D Interactive Cassette and the
 * emoji multi-speed FF/REW routine) into a dependency-injected controller.
 * It never reads or writes ambient app globals; every side effect is supplied
 * by {@link CassetteDeps}.
 */

import type { PhinTuningId, StudioProject } from "./types";

/** Playback multipliers cycled by the ⏪ / ⏩ transport buttons. */
export const SPEED_STEPS: readonly number[] = [2, 4, 6, 8];

/** Dash length of the countdown progress ring (see index.html SVG). */
export const COUNTDOWN_RING_CIRCUMFERENCE = 113.1;

/** Delay before a steady press turns into the hold-to-skip countdown. */
export const HOLD_DELAY_MS = 180;
/** Total length of the hold-to-skip countdown. */
export const HOLD_DURATION_MS = 960;
/** Repaint interval of the hold-to-skip countdown. */
export const HOLD_TICK_MS = 55;
/** One beat of the animated 3..2..1 song swap. */
export const SWAP_STEP_MS = 260;
/** Horizontal distance (px) that counts as a prev/next swipe. */
export const SWIPE_THRESHOLD_PX = 44;
/** Pause between the 3D eject animation and loading the next tape. */
export const EJECT_ANIMATION_MS = 220;

export type CassetteTimerHandle = ReturnType<typeof setTimeout>;
export type CassetteIntervalHandle = ReturnType<typeof setInterval>;

export interface CassetteTimers {
  setTimeout(fn: () => void, ms: number): CassetteTimerHandle;
  clearTimeout(handle: CassetteTimerHandle): void;
  setInterval(fn: () => void, ms: number): CassetteIntervalHandle;
  clearInterval(handle: CassetteIntervalHandle): void;
  now(): number;
}

export interface CassetteToastOptions {
  undoable?: boolean;
  channel?: string;
  variant?: "warn" | "info" | "error";
}

/** Result of committing a tape switch; applied by the host store. */
export interface CassetteSwitchOutcome {
  index: number;
  project: StudioProject;
  selectedLayerId: string | null;
  selectedClipId: string | null;
  playheadSec: number;
  phinTuning: PhinTuningId;
}

/** Transport surface used by {@link CassetteController.cycleScrubSpeed}. */
export interface CassetteTransport {
  getSpeed(): number;
  setSpeed(speed: number): void;
  getPlayheadSec(): number;
  setPlayheadSec(sec: number): void;
  isPlaying(): boolean;
  setPlaying(playing: boolean): void;
  isLooping(): boolean;
  totalSec(): number;
  startScrub(options: {
    speed: number;
    startSec: number;
    totalSec: number;
    loop: boolean;
    onTick(sec: number): void;
    onEnd(): void;
  }): void;
  updateButtons(): void;
}

export interface CassetteDeps {
  /** Read-only project list, in deck order. */
  getProjects(): readonly StudioProject[];
  /** Index of the tape currently loaded in the deck. */
  getActiveProjectIndex(): number;
  audio: { playTapeTick(freq: number): void };
  stopStudio(): void;
  rehydrateMedia(): void;
  persistState(): void;
  renderAll(): void;
  showToast(message: string, options?: CassetteToastOptions): void;
  /** Translation lookup, e.g. `t("tapeSkipHint")`. */
  t(key: string): string;
  /** Commit the switched tape (active id, selection, playhead, tuning). */
  applySwitch(outcome: CassetteSwitchOutcome): void;
  transport: CassetteTransport;
  /** Refresh the playhead while scrubbing. */
  refreshPlayhead?(): void;
  /** DOM lookup override, primarily for tests. */
  getElementById?(id: string): HTMLElement | null;
  timers?: CassetteTimers;
}

export interface CassetteController {
  setCountdownOverlay(visible: boolean, num?: number, pct?: number, label?: string, sub?: string): void;
  clearCassetteTimers(): void;
  finalizeCassetteSwitch(targetIdx: number): void;
  triggerCassetteSongSwitch(delta: number): void;
  skipActiveCassetteCountdown(): boolean;
  init3DCassetteGestures(): void;
  cycleScrubSpeed(dir: number): void;
  isCountdownActive(): boolean;
  destroy(): void;
}

const defaultTimers: CassetteTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle),
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length;
}

/**
 * Creates the cassette controller. The returned object is stateful (timers and
 * the in-flight swap target) but all app state lives behind the provided deps.
 */
export function createCassetteController(deps: CassetteDeps): CassetteController {
  const timers = deps.timers ?? defaultTimers;

  const byId = (id: string): HTMLElement | null => {
    if (deps.getElementById) return deps.getElementById(id);
    return typeof document === "undefined" ? null : document.getElementById(id);
  };

  let holdTimer: CassetteTimerHandle | null = null;
  let holdTick: CassetteIntervalHandle | null = null;
  let swapTimer: CassetteIntervalHandle | null = null;
  let ejectTimer: CassetteTimerHandle | null = null;
  let swapTargetIdx: number | null = null;

  let gestureCleanup: (() => void) | null = null;

  function clearCassetteTimers(): void {
    if (holdTimer !== null) {
      timers.clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (holdTick !== null) {
      timers.clearInterval(holdTick);
      holdTick = null;
    }
    if (swapTimer !== null) {
      timers.clearInterval(swapTimer);
      swapTimer = null;
    }
    if (ejectTimer !== null) {
      timers.clearTimeout(ejectTimer);
      ejectTimer = null;
    }
    swapTargetIdx = null;
  }

  function setCountdownOverlay(
    visible: boolean,
    num = 0,
    pct = 0,
    label = "",
    sub?: string,
  ): void {
    const overlay = byId("cassetteCountdownOverlay");
    if (!overlay) return;

    if (!visible) {
      overlay.classList.add("hidden");
      return;
    }

    overlay.classList.remove("hidden");

    const ring = byId("countdownRingFg");
    if (ring) {
      const offset = COUNTDOWN_RING_CIRCUMFERENCE * (1 - clamp01(pct));
      ring.style.strokeDashoffset = offset.toFixed(1);
    }

    const numEl = byId("countdownNum");
    if (numEl && numEl.textContent !== String(num)) {
      numEl.textContent = String(num);
      // Retrigger the pop keyframe cleanly.
      numEl.style.animation = "none";
      void numEl.offsetWidth;
      numEl.style.animation = "";
    }

    const labelEl = byId("countdownLabel");
    if (labelEl) labelEl.textContent = label;

    const subEl = byId("countdownSub");
    if (subEl) subEl.textContent = sub || deps.t("tapeSkipHint");
  }

  function finalizeCassetteSwitch(targetIdx: number): void {
    clearCassetteTimers();

    const projects = deps.getProjects();
    if (!projects.length) return;

    const safeIdx = wrapIndex(targetIdx, projects.length);
    const project = projects[safeIdx];
    const firstLayer = (project.layers || [])[0];

    deps.stopStudio();
    deps.applySwitch({
      index: safeIdx,
      project,
      selectedLayerId: firstLayer ? firstLayer.id : null,
      selectedClipId: null,
      playheadSec: 0,
      // Sensible default Phin tuning for the switched song's key.
      phinTuning: project.musicalKey === "D_minor" ? "Gm" : "Am",
    });

    const tuningSelect = byId("phinTuningSelect") as HTMLSelectElement | null;
    if (tuningSelect) tuningSelect.value = project.musicalKey === "D_minor" ? "Gm" : "Am";

    setCountdownOverlay(false);

    const shell = byId("cassette3dShell");
    if (shell) {
      shell.classList.remove("eject-left", "eject-right", "holding", "is-dragging");
      shell.style.transform = "";
    }

    deps.audio.playTapeTick(660);
    deps.rehydrateMedia();
    deps.persistState();
    deps.renderAll();
    deps.showToast(`${deps.t("cassetteLoaded")}: ${project.title}`);
  }

  function triggerCassetteSongSwitch(delta: number): void {
    const projects = deps.getProjects();
    if (projects.length <= 1) return;

    clearCassetteTimers();

    const curIdx = deps.getActiveProjectIndex();
    const targetIdx = wrapIndex(curIdx + delta, projects.length);
    swapTargetIdx = targetIdx;

    const shell = byId("cassette3dShell");
    const target = projects[targetIdx];
    const label = delta < 0 ? `← ${target.title}` : `${target.title} →`;

    let step = 3;
    setCountdownOverlay(true, step, 0.33, label, deps.t("tapeSkipHint"));
    deps.audio.playTapeTick(delta < 0 ? 380 : 520);

    swapTimer = timers.setInterval(() => {
      step -= 1;
      if (step === 2) {
        setCountdownOverlay(true, 2, 0.66, label, deps.t("tapeSkipHint"));
        if (shell) shell.classList.add(delta < 0 ? "eject-left" : "eject-right");
        deps.audio.playTapeTick(delta < 0 ? 430 : 580);
      } else if (step === 1) {
        setCountdownOverlay(true, 1, 1, label, deps.t("tapeSkipHint"));
        deps.audio.playTapeTick(delta < 0 ? 490 : 640);
      } else {
        finalizeCassetteSwitch(targetIdx);
      }
    }, SWAP_STEP_MS);
  }

  function skipActiveCassetteCountdown(): boolean {
    if (swapTimer !== null && swapTargetIdx !== null) {
      finalizeCassetteSwitch(swapTargetIdx);
      return true;
    }
    return false;
  }

  function init3DCassetteGestures(): void {
    if (gestureCleanup) return;

    const stage = byId("cassette3dStage");
    const shell = byId("cassette3dShell");
    const overlay = byId("cassetteCountdownOverlay");
    if (!stage || !shell) return;

    const cleanupFns: Array<() => void> = [];

    if (overlay) {
      const onOverlayClick = (ev: Event): void => {
        ev.stopPropagation();
        skipActiveCassetteCountdown();
      };
      overlay.addEventListener("click", onOverlayClick);
      cleanupFns.push(() => overlay.removeEventListener("click", onOverlayClick));
    }

    let pointerDown = false;
    let startX = 0;
    let startY = 0;
    let movedFar = false;
    let holdTriggered = false;
    let holdStarted = false;

    const cancelHold = (notify: boolean): void => {
      if (holdTimer !== null) {
        timers.clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (holdTick !== null) {
        timers.clearInterval(holdTick);
        holdTick = null;
      }
      shell.classList.remove("holding");
      if (holdStarted && !holdTriggered && swapTimer === null) {
        setCountdownOverlay(false);
        if (notify) deps.showToast(deps.t("toastHoldCancel"));
      }
      holdStarted = false;
    };

    const onPointerDown = (ev: PointerEvent): void => {
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      if (skipActiveCassetteCountdown()) return;

      pointerDown = true;
      startX = ev.clientX;
      startY = ev.clientY;
      movedFar = false;
      holdTriggered = false;
      holdStarted = false;
      shell.classList.add("is-dragging");
      try {
        stage.setPointerCapture(ev.pointerId);
      } catch {
        /* pointer capture is best-effort */
      }

      // Start the press-and-hold animated countdown after a steady 180ms.
      holdTimer = timers.setTimeout(() => {
        if (!pointerDown || movedFar) return;
        holdStarted = true;
        shell.classList.add("holding");
        const t0 = timers.now();
        deps.audio.playTapeTick(440);

        holdTick = timers.setInterval(() => {
          const elapsed = timers.now() - t0;
          const pct = clamp01(elapsed / HOLD_DURATION_MS);
          const remNum = Math.max(1, Math.ceil(((HOLD_DURATION_MS - elapsed) / HOLD_DURATION_MS) * 3));
          setCountdownOverlay(
            true,
            remNum,
            pct,
            `${deps.t("cassetteHolding")} ${remNum}...`,
            deps.t("cassetteNextSong"),
          );
          if (elapsed >= HOLD_DURATION_MS) {
            holdTriggered = true;
            cancelHold(false);
            pointerDown = false;
            shell.classList.remove("is-dragging");
            shell.style.transform = "";
            // Smooth 3D eject & load next song.
            shell.classList.add("eject-right");
            ejectTimer = timers.setTimeout(
              () => finalizeCassetteSwitch(deps.getActiveProjectIndex() + 1),
              EJECT_ANIMATION_MS,
            );
          }
        }, HOLD_TICK_MS);
      }, HOLD_DELAY_MS);
    };

    const onPointerMove = (ev: PointerEvent): void => {
      if (!pointerDown) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) > 14 || Math.abs(dy) > 18) {
        movedFar = true;
        cancelHold(false);
      }
      // Interactive 3D tilt following the pointer swipe.
      const clampedDx = Math.max(-70, Math.min(70, dx));
      const rotY = clampedDx * 0.34;
      shell.style.transform = `rotateX(7deg) rotateY(${rotY.toFixed(1)}deg) translateX(${(
        clampedDx * 0.45
      ).toFixed(1)}px)`;
    };

    const finishGesture = (ev: PointerEvent): void => {
      if (!pointerDown) return;
      pointerDown = false;
      const dx = ev.clientX - startX;
      shell.classList.remove("is-dragging");
      shell.style.transform = "";

      if (holdTriggered) return;
      cancelHold(true);

      // Swipe left = previous song, swipe right = next song.
      if (dx <= -SWIPE_THRESHOLD_PX) {
        triggerCassetteSongSwitch(-1);
      } else if (dx >= SWIPE_THRESHOLD_PX) {
        triggerCassetteSongSwitch(1);
      }
    };

    const onPointerCancel = (): void => {
      pointerDown = false;
      shell.classList.remove("is-dragging");
      shell.style.transform = "";
      cancelHold(false);
    };

    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", finishGesture);
    stage.addEventListener("pointercancel", onPointerCancel);
    cleanupFns.push(() => {
      stage.removeEventListener("pointerdown", onPointerDown);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", finishGesture);
      stage.removeEventListener("pointercancel", onPointerCancel);
    });

    gestureCleanup = () => {
      for (const fn of cleanupFns) fn();
    };
  }

  function cycleScrubSpeed(dir: number): void {
    const transport = deps.transport;
    const totalSec = transport.totalSec();

    let nextMult = SPEED_STEPS[0];
    if (Math.sign(transport.getSpeed()) === dir) {
      const idx = SPEED_STEPS.indexOf(Math.abs(transport.getSpeed()));
      nextMult = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    }

    transport.setSpeed(dir * nextMult);
    transport.setPlaying(false);

    let playhead = transport.getPlayheadSec();
    // Wrap so rewinding at 0s or forwarding at the end immediately shows motion.
    if (dir < 0 && playhead <= 0.1) playhead = totalSec;
    if (dir > 0 && playhead >= totalSec - 0.1) playhead = 0;
    transport.setPlayheadSec(playhead);

    transport.startScrub({
      speed: transport.getSpeed(),
      startSec: playhead,
      totalSec,
      loop: transport.isLooping(),
      onTick: (sec) => {
        transport.setPlayheadSec(sec);
        deps.refreshPlayhead?.();
      },
      onEnd: () => {
        transport.setSpeed(0);
        transport.updateButtons();
      },
    });

    transport.updateButtons();
    const badge = dir < 0 ? "« REW" : "FF »";
    deps.showToast(`${deps.t("toastSpeedSet")} ${badge} ×${nextMult}`, { channel: "speed" });
  }

  function destroy(): void {
    clearCassetteTimers();
    if (gestureCleanup) {
      gestureCleanup();
      gestureCleanup = null;
    }
    swapTargetIdx = null;
  }

  return {
    setCountdownOverlay,
    clearCassetteTimers,
    finalizeCassetteSwitch,
    triggerCassetteSongSwitch,
    skipActiveCassetteCountdown,
    init3DCassetteGestures,
    cycleScrubSpeed,
    isCountdownActive: () => swapTimer !== null,
    destroy,
  };
}
