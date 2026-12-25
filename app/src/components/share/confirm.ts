import { Platform } from 'react-native';

import { showConfirm, type DialogTone } from '@/components/ui/dialog';
import { getConfiguredApiBase } from '@/lib/api';

/** Ask before a destructive action using Melodify's unified modal dialog. */
export function confirmAction(title: string, message: string, okLabel: string, onOk: () => void, tone?: DialogTone) {
  showConfirm({ title, message, confirmLabel: okLabel, tone, onConfirm: onOk });
}

/** Share pages are served by this site; the phone app uses the site its API address belongs to. */
export const shareUrl = (token: string) => `${Platform.OS === 'web' ? window.location.origin : getConfiguredApiBase()}/s/${token}`;
