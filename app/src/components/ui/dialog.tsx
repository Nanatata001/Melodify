/**
 * Unified Melodify-themed modal dialog (alert & confirm) replacing browser window.alert/confirm
 * and native Alert.alert with semantic UX tones matching the app's minimal design system.
 */
import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { R, S, shadowsFor, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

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

type DialogItem =
  | ({ kind: 'alert' } & AlertOptions)
  | ({ kind: 'confirm' } & ConfirmOptions);

function toneMetaFor(C: Colors): Record<DialogTone, { bg: string; fg: string; icon: IconName; btnKind: 'primary' | 'danger' }> {
  return {
    info: { bg: C.primarySoft, fg: C.primaryInk, icon: 'info', btnKind: 'primary' },
    ok: { bg: C.mintSoft, fg: C.mintInk, icon: 'check', btnKind: 'primary' },
    warn: { bg: C.amberSoft, fg: C.amberInk, icon: 'alert', btnKind: 'primary' },
    danger: { bg: C.roseSoft, fg: C.roseInk, icon: 'alert', btnKind: 'danger' },
  };
}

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

function dismissCurrent() {
  queue = queue.slice(1);
  emit();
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

/** Mount once in the root layout (`src/app/_layout.tsx`). */
export function DialogHost() {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [item, setItem] = useState<DialogItem | null>(() => queue[0] ?? null);

  useEffect(() => {
    listeners.add(setItem);
    return () => {
      listeners.delete(setItem);
    };
  }, []);

  const handleCancel = () => {
    if (!item) return;
    const cur = item;
    dismissCurrent();
    if (cur.kind === 'confirm') cur.onCancel?.();
    else cur.onClose?.();
  };

  const handleConfirm = () => {
    if (!item) return;
    const cur = item;
    dismissCurrent();
    if (cur.kind === 'confirm') cur.onConfirm();
    else cur.onClose?.();
  };

  useEffect(() => {
    if (!item || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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
          accessibilityLabel="ปิดหน้าต่าง"
          style={StyleSheet.absoluteFill}
          onPress={handleCancel}
        />
        <View style={styles.card} accessibilityViewIsModal>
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
                      label={item.cancelLabel ?? 'ยกเลิก'}
                      onPress={handleCancel}
                    />
                  </View>
                  <View style={styles.actionBtn}>
                    <Button
                      block
                      kind={confirmKind}
                      label={item.confirmLabel ?? 'ยืนยัน'}
                      onPress={handleConfirm}
                    />
                  </View>
                </>
              ) : (
                <View style={styles.actionBtn}>
                  <Button
                    block
                    kind={tone === 'danger' ? 'danger' : 'primary'}
                    label={item.buttonLabel ?? 'ตกลง'}
                    onPress={handleConfirm}
                  />
                </View>
              )}
            </Row>
          </Stack>
        </View>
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
      width: '100%' as const,
      maxWidth: 420,
      backgroundColor: C.surface,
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
