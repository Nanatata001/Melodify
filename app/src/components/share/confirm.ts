import { showConfirm, type DialogTone } from '@/components/ui/dialog';

/** Ask before a destructive action using Melodify's unified modal dialog. */
export function confirmAction(title: string, message: string, okLabel: string, onOk: () => void, tone?: DialogTone) {
  showConfirm({ title, message, confirmLabel: okLabel, tone, onConfirm: onOk });
}

export const shareUrl = (token: string) => `melodify.app/s/${token}`;
