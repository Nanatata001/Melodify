type T = (key: string, fallback?: string) => string;

/** The server forgot a queued job (restart wipes its queue); the caller may submit it again, once. */
export const jobLost = (message: string) => Object.assign(new Error(message), { name: 'QueueJobLost' });
export const isJobLost = (err: unknown) => err instanceof Error && err.name === 'QueueJobLost';

function statusOf(err: unknown): number | null {
  const e = err as { status?: unknown; statusCode?: unknown; message?: unknown } | null;
  const s = Number(e?.status ?? e?.statusCode);
  if (Number.isInteger(s) && s >= 100) return s;
  const m = /\b(?:HTTP\s*)?(401|403|404|410|413|429|5\d\d)\b/.exec(typeof e?.message === 'string' ? e.message : '');
  return m ? Number(m[1]) : null;
}

/** Short, plain-language message for a failed request. Never returns raw stack or HTTP text. */
export function friendlyError(err: unknown, t: T, fallback?: string): string {
  const e = err as { name?: unknown; message?: unknown } | null;
  const msg = typeof e?.message === 'string' ? e.message : '';
  const segment = /^Segment exceeds (\d+(?:\.\d+)?) s$/.exec(msg);
  if (segment) return t('errSegment').replace('{seconds}', segment[1]);
  if (msg === 'Audio unavailable') return t('errAudioGone');
  if (msg === 'Separated audio unavailable') return t('errNoStem');
  if (msg === 'Audio consent required') return t('clipConsentNeeded');
  if (msg === 'Unreadable audio') return t('uploadTheFileMayBeDamaged');
  if (msg.startsWith('File exceeds ')) return t('errTooLarge');
  const status = statusOf(err);
  if (status === 401) return t('errSignIn', 'กรุณาเข้าสู่ระบบอีกครั้ง');
  if (status === 403) return t('errForbidden', 'คุณไม่มีสิทธิ์ทำรายการนี้');
  if (status === 404 || status === 410) return t('errNotFound', 'ไม่พบข้อมูลนี้ หรือถูกลบไปแล้ว');
  if (status === 413) return t('errTooLarge', 'ไฟล์ใหญ่เกินไป ลองใช้ไฟล์ที่เล็กลง');
  if (status === 429) return t('errBusy', 'มีคนใช้งานเยอะ รอสักครู่แล้วลองใหม่');
  if (status !== null && status >= 500) return t('errServer', 'ระบบขัดข้องชั่วคราว ลองใหม่อีกครั้ง');
  if (e?.name === 'TimeoutError' || /timeout|timed out/i.test(msg)) return t('errTimeout', 'ใช้เวลานานเกินไป ลองใหม่อีกครั้ง');
  if (/network|failed to fetch|load failed|offline/i.test(msg)) return t('errNetwork', 'เชื่อมต่ออินเทอร์เน็ตไม่ได้ ตรวจสอบสัญญาณแล้วลองใหม่');
  return fallback ?? t('errUnknown', 'เกิดข้อผิดพลาด ลองใหม่อีกครั้ง');
}
