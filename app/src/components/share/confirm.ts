import { Alert, Platform } from 'react-native';

/** Ask before a destructive action: Alert on native, window.confirm on web. */
export function confirmAction(title: string, message: string, okLabel: string, onOk: () => void) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onOk();
    return;
  }
  Alert.alert(title, message, [
    { text: 'ไม่ต้อง', style: 'cancel' },
    { text: okLabel, style: 'destructive', onPress: onOk },
  ]);
}

export const shareUrl = (token: string) => `melodify.app/s/${token}`;
