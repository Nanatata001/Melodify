/**
 * Unified Melodify-themed modal dialog (alert & confirm) replacing browser window.alert/confirm
 * and native Alert.alert with semantic UX tones matching the app's minimal design system.
 */
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { currentDialog, dismissCurrent, subscribeDialog, type DialogItem, type DialogTone } from '@/lib/dialog-queue';
import { R, S, shadowsFor, type Colors } from '@/theme/tokens';
import { useI18n } from '@/lib/v13/i18n';
import { V13_DARK } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

export {
  inferDialogTone,
  isDialogOpen,
  showAlert,
  showConfirm,
  type AlertOptions,
  type ConfirmOptions,
  type DialogTone,
} from '@/lib/dialog-queue';

/** Presses within this window after a queued dialog replaces the previous one are ignored (double-click guard). */
const PRESS_GUARD_MS = 250;

function toneMetaFor(C: Colors): Record<DialogTone, { bg: string; fg: string; icon: IconName; btnKind: 'primary' | 'danger' }> {
  return {
    info: { bg: C.primarySoft, fg: C.primaryInk, icon: 'info', btnKind: 'primary' },
    ok: { bg: C.mintSoft, fg: C.mintInk, icon: 'check', btnKind: 'primary' },
    warn: { bg: C.amberSoft, fg: C.amberInk, icon: 'alert', btnKind: 'primary' },
    danger: { bg: C.roseSoft, fg: C.roseInk, icon: 'alert', btnKind: 'danger' },
  };
}

/** Mount once in the root layout (`src/app/_layout.tsx`). */
export function DialogHost() {
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [item, setItem] = useState<DialogItem | null>(currentDialog);
  // When a queued dialog replaces the one just dismissed, a fast double-click would otherwise
  // land on (and confirm) the next dialog. Record when such a replacement was shown.
  const shownAt = useRef(0);
  const prevItem = useRef<DialogItem | null>(item);

  useEffect(() => subscribeDialog(setItem), []);

  useEffect(() => {
    shownAt.current = prevItem.current && item ? Date.now() : 0;
    prevItem.current = item;
  }, [item]);

  const tooSoon = () => shownAt.current > 0 && Date.now() - shownAt.current < PRESS_GUARD_MS;

  const handleCancel = () => {
    if (!item || tooSoon()) return;
    const cur = item;
    dismissCurrent();
    if (cur.kind === 'confirm') cur.onCancel?.();
    else cur.onClose?.();
  };

  const handleConfirm = () => {
    if (!item || tooSoon()) return;
    const cur = item;
    dismissCurrent();
    if (cur.kind === 'confirm') cur.onConfirm();
    else cur.onClose?.();
  };

  if (!item) return null;

  const tone = item.tone ?? 'info';
  const meta = toneMetaFor(C)[tone];
  const confirmKind = item.kind === 'confirm' && tone === 'danger' ? 'danger' : 'primary';

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      accessibilityLabel={item.title}
      onRequestClose={handleCancel}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('btnClose')}
          style={StyleSheet.absoluteFill}
          onPress={handleCancel}
        />
        <ScrollView style={styles.card} accessibilityViewIsModal keyboardShouldPersistTaps="handled">
          <View style={[styles.accentBar, { backgroundColor: meta.fg }]} />
          <Stack gap={S.md} style={styles.body}>
            <Row gap={S.md} style={{ alignItems: 'flex-start' }}>
              <View style={[styles.iconBadge, { backgroundColor: meta.bg }]}>
                <Icon name={meta.icon} size={22} color={meta.fg} />
              </View>
              <Stack gap={S.xs} style={{ flex: 1, minWidth: 0 }}>
                <T v="h3" accessibilityRole="header">{item.title}</T>
                {item.message ? <T v="small" muted>{item.message}</T> : null}
              </Stack>
            </Row>

            <Row gap={S.sm} style={styles.actions}>
              {item.kind === 'confirm' ? (
                <>
                  <View style={styles.actionBtn}>
                    <Button
                      block
                      kind="ghost"
                      label={item.cancelLabel ?? t('btnCancel')}
                      onPress={handleCancel}
                    />
                  </View>
                  <View style={styles.actionBtn}>
                    <Button
                      block
                      kind={confirmKind}
                      label={item.confirmLabel ?? t('btnConfirm')}
                      onPress={handleConfirm}
                    />
                  </View>
                </>
              ) : (
                <View style={styles.actionBtn}>
                  <Button
                    block
                    kind={tone === 'danger' ? 'danger' : 'primary'}
                    label={item.buttonLabel ?? t('dialogOk')}
                    onPress={handleConfirm}
                  />
                </View>
              )}
            </Row>
          </Stack>
        </ScrollView>
      </View>
    </Modal>
  );
}

const makeStyles = (C: Colors, isDark: boolean) => {
  const { shadow2 } = shadowsFor(isDark);
  return {
    backdrop: {
      flex: 1,
      backgroundColor: C.scrim,
      justifyContent: 'center' as const,
      alignItems: 'center' as const,
      padding: S.lg,
    },
    card: {
      flexGrow: 0,
      maxHeight: '100%',
      width: '100%' as const,
      maxWidth: 420,
      backgroundColor: V13_DARK.glassModal,
      borderRadius: R.lg,
      borderWidth: 1,
      borderColor: C.line,
      overflow: 'hidden' as const,
      ...shadow2,
    },
    accentBar: {
      height: 3,
      width: '100%' as const,
      opacity: 0.85,
    },
    body: {
      padding: S.xl,
      gap: S.lg,
    },
    iconBadge: {
      width: 44,
      height: 44,
      borderRadius: R.md,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      flexShrink: 0,
    },
    actions: {
      justifyContent: 'flex-end' as const,
      flexWrap: 'wrap' as const,
    },
    actionBtn: {
      flex: 1,
      minWidth: 120,
    },
  };
};
