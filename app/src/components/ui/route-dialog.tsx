import { useIsFocused } from 'expo-router/react-navigation';
import { useLayoutEffect, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { uploadOpener } from '@/components/v13/shell/upload-bus';
import { R, S } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

export function RouteDialog({ title, onClose, maxWidth, children }: {
  title: string; onClose: () => void; maxWidth: number; children: ReactNode;
}) {
  const { C } = useTheme();
  // The web Modal floats above every page, so it hides while a page opened from it (sign-in, privacy) is in front.
  const focused = useIsFocused();
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    return () => {
      const trigger = uploadOpener();
      // The previous modal becomes focusable again after the portal unmounts.
      if (trigger instanceof HTMLElement) requestAnimationFrame(() => trigger.focus());
    };
  }, []);
  if (Platform.OS !== 'web') return <View style={{ flex: 1, backgroundColor: C.bg }}>{children}</View>;
  return (
    <Modal transparent visible={focused} accessibilityLabel={title} onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: S.lg }}>
        <Pressable accessible={false} tabIndex={-1} style={StyleSheet.absoluteFill} onPress={onClose} />
        <View testID="route-panel" style={{ width: '100%', maxWidth, maxHeight: '100%', backgroundColor: C.bg, borderRadius: R.lg, overflow: 'hidden' }}>
          {children}
        </View>
      </View>
    </Modal>
  );
}
