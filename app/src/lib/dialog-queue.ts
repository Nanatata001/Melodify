/**
 * Pure dialog queue (no React Native / UI imports) behind the themed alert & confirm popups.
 * Kept separate from `components/ui/dialog.tsx` so non-UI modules (e.g. the app store) can
 * raise dialogs without importing the UI tree (avoids a store -> dialog -> theme -> store cycle).
 */

export type DialogTone = 'info' | 'ok' | 'warn' | 'danger';

export type AlertOptions = {
  title: string;
  message?: string;
  tone?: DialogTone;
  buttonLabel?: string;
  onClose?: () => void;
};

export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
  onConfirm: () => void;
  onCancel?: () => void;
};

export type DialogItem =
  | ({ kind: 'alert' } & AlertOptions)
  | ({ kind: 'confirm' } & ConfirmOptions);

/** Infer a sensible semantic tone from Thai/English title & action labels when caller omits `tone`. */
export function inferDialogTone(title: string, actionLabel = ''): DialogTone {
  const s = `${title} ${actionLabel}`.toLowerCase();
  if (/ลบ|ถาวร|ยกเลิกลิงก์|delete|remove|wipe|ไม่สำเร็จ|ผิดพลาด|error/.test(s)) return 'danger';
  if (/ล้าง|เขียนทับ|เตือน|ระวัง|warn|reset|clear|overwrite/.test(s)) return 'warn';
  if (/สำเร็จ|เรียบร้อย|บันทึกแล้ว|คัดลอกแล้ว|done|success/.test(s)) return 'ok';
  return 'info';
}

type Listener = (item: DialogItem | null) => void;
const listeners = new Set<Listener>();
let queue: DialogItem[] = [];

function emit() {
  const current = queue[0] ?? null;
  listeners.forEach((fn) => fn(current));
}

function enqueue(item: DialogItem) {
  queue = [...queue, item];
  emit();
}

/** The dialog currently on screen (head of the queue), or null. */
export function currentDialog(): DialogItem | null {
  return queue[0] ?? null;
}

/** True while any dialog is shown or queued. */
export function isDialogOpen(): boolean {
  return queue.length > 0;
}

/** Remove the dialog on screen and show the next queued one (if any). */
export function dismissCurrent() {
  queue = queue.slice(1);
  emit();
}

/** Subscribe to the current dialog; returns an unsubscribe function. */
export function subscribeDialog(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Show a themed informational/warning/success/error popup dialog. */
export function showAlert(opts: AlertOptions) {
  enqueue({
    kind: 'alert',
    ...opts,
    tone: opts.tone ?? inferDialogTone(opts.title, opts.message ?? ''),
  });
}

/** Show a themed confirmation dialog with Cancel + Confirm buttons. */
export function showConfirm(opts: ConfirmOptions) {
  enqueue({
    kind: 'confirm',
    ...opts,
    tone: opts.tone ?? inferDialogTone(opts.title, opts.confirmLabel ?? ''),
  });
}
