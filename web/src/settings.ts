/** Small per-device settings kept in localStorage (always wrapped: storage may be blocked). */
import { clampLatency } from "./timing";

const LATENCY_KEY = "melodify.latencyMs";

function read(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (typeof window === "undefined") return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

/** Stored latency (ms) or null when the user never changed it. */
export function storedLatencyMs(): number | null {
  const v = read(LATENCY_KEY);
  if (v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? clampLatency(n) : null;
}
export function saveLatencyMs(ms: number | null) {
  write(LATENCY_KEY, ms === null ? null : String(clampLatency(ms)));
}

/** Vibrato display stays hidden to keep the beginner score focused on h/p. */
export function vibratoEnabled(): boolean {
  return false;
}
