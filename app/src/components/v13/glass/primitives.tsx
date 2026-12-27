/**
 * Melody Studio v1.3 — glass UI primitives (Obsidian + Champagne Gold).
 *
 * Ported from the CSS in `web/src/styles/v13-glass.css` to React Native. The
 * five components below (`GlassCard`, `GlassButton`, `GlassBadge`, `GlassPill`,
 * `GlassModal`) are the whole v1.3 surface vocabulary; screens compose them
 * instead of writing one-off styles.
 *
 * Cross-platform notes:
 * - iOS 26+ uses the real Liquid Glass API from `expo-glass-effect`.
 * - Android and web fall back to translucent `View` surfaces using the same
 *   `V13_DARK` / `V13_LIGHT` tokens, so the layout and contrast never change.
 * - Colours come from `useTheme().isDark`, so the v1.3 palette follows the
 *   app-wide light/dark setting.
 */
import type { ReactNode } from 'react';
import {
  Modal,
  ScrollView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';

import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_GOLD_AURA, V13_LIGHT, V13_RADIUS, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';

/** Web-only hover rise for tappable cards; the root stylesheet eases it in. */
export const cardHover: ViewStyle | null = Platform.OS === 'web' ? { transform: [{ translateY: -2 }] } : null;

export type GlassTone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';
export type GlassButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type GlassButtonSize = 'sm' | 'md' | 'lg';
export type GlassSpace = keyof typeof V13_SPACE;

/** React Native Web ignores accessibilityState, so a toggle also says its state the web's own way (not in RN's types). */
export const pressedState = (selected?: boolean) => ({ 'aria-pressed': selected }) as object;

/** A box of plain text holds nothing to stop at; as a stop itself it can be scrolled with the arrow keys. */
export const keyboardStop = Platform.OS === 'web' ? { tabIndex: 0 } as const : null;

/** Liquid Glass is iOS-only; the module reports `false` everywhere else. */
const LIQUID_GLASS = Platform.OS === 'ios' && isGlassEffectAPIAvailable();

/** `useTheme()` + the v1.3 palette resolved for the current scheme. */
function useGlass() {
  const { isDark, shadow1, shadow2 } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  return { T, isDark, shadow1, shadow2 };
}

function toneColors(T: V13Colors, tone: GlassTone): { bg: string; fg: string; border: string } {
  switch (tone) {
    case 'accent':
      return { bg: T.accentSoft, fg: T.accent, border: T.accentBorder };
    case 'ok':
      return { bg: T.okSoft, fg: T.ok, border: T.ok };
    case 'warn':
      return { bg: T.warnSoft, fg: T.warn, border: T.warn };
    case 'danger':
      return { bg: T.dangerSoft, fg: T.danger, border: T.danger };
    default:
      return { bg: T.glass2, fg: T.text2, border: T.border };
  }
}

const space = (value: GlassSpace | number | undefined, fallback: number): number =>
  typeof value === 'number' ? value : V13_SPACE[value ?? 'md'] ?? fallback;

/* -------------------------------------------------------------------------- */
/* Card                                                                        */
/* -------------------------------------------------------------------------- */

export interface GlassCardProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Hairline border + specular sheen (default true). */
  bordered?: boolean;
  /** Inner padding preset or raw number. */
  padding?: GlassSpace | number;
  radius?: number;
  tone?: GlassTone;
  /** Raise the card with the theme's level-2 shadow. */
  elevated?: boolean;
  /** Makes the card pressable while keeping the same surface. */
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}

export function GlassCard({
  children,
  style,
  bordered = true,
  padding = 'lg',
  radius = V13_RADIUS.lg,
  tone = 'neutral',
  elevated = false,
  onPress,
  accessibilityLabel,
  testID,
}: GlassCardProps) {
  const { T, shadow1, shadow2 } = useGlass();
  const tint = toneColors(T, tone);

  const surface: StyleProp<ViewStyle> = [
    styles.card,
    {
      borderRadius: radius,
      padding: space(padding, V13_SPACE.lg),
      backgroundColor: tone === 'neutral' ? T.glass1 : tint.bg,
      borderColor: bordered ? tint.border : 'transparent',
      borderWidth: bordered ? StyleSheet.hairlineWidth : 0,
    },
    elevated ? shadow2 ?? shadow1 : null,
    style,
  ];

  const body = (
    <>
      {bordered && <View pointerEvents="none" style={[styles.sheen, { borderRadius: radius }]} />}
      {children}
    </>
  );

  const surfaceNode = LIQUID_GLASS ? (
    <GlassView
      glassEffectStyle="regular"
      tintColor={tone === 'neutral' ? undefined : tint.bg}
      style={surface}
      testID={testID}
    >
      {body}
    </GlassView>
  ) : (
    <View testID={testID} style={surface}>
      {body}
    </View>
  );

  if (!onPress) return surfaceNode;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [hovered && cardHover, pressed && styles.pressed]}
    >
      {surfaceNode}
    </Pressable>
  );
}

/* -------------------------------------------------------------------------- */
/* Button                                                                      */
/* -------------------------------------------------------------------------- */

export interface GlassButtonProps {
  label: string;
  onPress?: () => void;
  variant?: GlassButtonVariant;
  size?: GlassButtonSize;
  /** Rendered before the label (emoji, glyph or icon component). */
  icon?: ReactNode;
  disabled?: boolean;
  /** Stretch to the container width (project-card action rows). */
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

const BTN_HEIGHT: Record<GlassButtonSize, number> = { sm: 40, md: 44, lg: 52 };
const BTN_FONT: Record<GlassButtonSize, number> = { sm: 13, md: 14, lg: 16 };
const BTN_PAD: Record<GlassButtonSize, number> = { sm: 12, md: 16, lg: 20 };

export function GlassButton({
  label,
  onPress,
  variant = 'secondary',
  size = 'md',
  icon,
  disabled = false,
  fullWidth = false,
  style,
  labelStyle,
  accessibilityLabel,
  testID,
}: GlassButtonProps) {
  const { T } = useGlass();

  const palette = (() => {
    switch (variant) {
      case 'primary':
        return { bg: T.accent, fg: T.accentInk, border: T.accent };
      case 'danger':
        return { bg: T.dangerSoft, fg: T.danger, border: T.danger };
      case 'ghost':
        return { bg: 'transparent', fg: T.text2, border: T.border };
      default:
        return { bg: T.glass2, fg: T.text, border: T.borderStrong };
    }
  })();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      hitSlop={size === 'sm' ? 4 : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          minHeight: BTN_HEIGHT[size],
          paddingHorizontal: BTN_PAD[size],
          borderRadius: V13_RADIUS.md,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          opacity: disabled ? 0.45 : 1,
        },
        variant === 'primary' && !disabled && V13_GOLD_AURA,
        fullWidth && styles.fullWidth,
        pressed && !disabled && styles.pressed,
        style,
      ]}
    >
      {icon ? <View style={styles.buttonIcon}>{icon}</View> : null}
      <Text
        style={[
          styles.buttonLabel,
          { fontSize: BTN_FONT[size], color: palette.fg },
          variant === 'primary' && styles.primaryLabel,
          labelStyle,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/* -------------------------------------------------------------------------- */
/* Badge                                                                       */
/* -------------------------------------------------------------------------- */

export interface GlassBadgeProps {
  label: string;
  tone?: GlassTone;
  /** Rendered before the label. */
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function GlassBadge({ label, tone = 'neutral', icon, style, testID }: GlassBadgeProps) {
  const { T } = useGlass();
  const c = toneColors(T, tone);
  return (
    <View
      testID={testID}
      style={[
        styles.badge,
        { backgroundColor: c.bg, borderColor: c.border },
        style,
      ]}
    >
      {icon ? <View style={styles.badgeIcon}>{icon}</View> : null}
      <Text style={[styles.badgeLabel, { color: c.fg }]}>
        {label}
      </Text>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Pill (selectable chip / segmented control item)                             */
/* -------------------------------------------------------------------------- */

export interface GlassPillProps {
  label: string;
  /** Selected state — accent fill, ink text. Leave it out for a plain action. */
  active?: boolean;
  onPress?: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

export function GlassPill({
  label,
  active,
  onPress,
  icon,
  disabled = false,
  style,
  accessibilityLabel,
  testID,
}: GlassPillProps) {
  const { T } = useGlass();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: active, disabled }}
      {...pressedState(active)}
      testID={testID}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        {
          backgroundColor: active ? T.accentSoft : T.glass2,
          borderColor: active ? T.accentBorder : T.border,
          opacity: disabled ? 0.45 : 1,
        },
        pressed && !disabled && styles.pressed,
        style,
      ]}
    >
      {icon ? <View style={styles.buttonIcon}>{icon}</View> : null}
      <Text style={[styles.pillLabel, { color: active ? T.accent : T.text2 }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/* -------------------------------------------------------------------------- */
/* Modal                                                                       */
/* -------------------------------------------------------------------------- */

export interface GlassModalProps {
  visible: boolean;
  onClose?: () => void;
  title?: string;
  subtitle?: string;
  children?: ReactNode;
  /** Action row pinned under the content. */
  footer?: ReactNode;
  /** Dismiss when the backdrop is tapped (default true). */
  dismissOnBackdrop?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function GlassModal({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  dismissOnBackdrop = true,
  style,
  testID,
}: GlassModalProps) {
  const { t } = useI18n();
  const { T, isDark, shadow2 } = useGlass();

  return (
    <Modal
      visible={visible}
      accessibilityLabel={title}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.backdrop,
          { backgroundColor: isDark ? 'rgba(7, 9, 13, 0.72)' : 'rgba(234, 237, 244, 0.72)' },
        ]}
      >
        <Pressable
          accessible={false}
          tabIndex={-1}
          style={StyleSheet.absoluteFill}
          onPress={dismissOnBackdrop ? onClose : undefined}
        />
        <View
          testID={testID}
          style={[
            styles.modalPanel,
            {
              backgroundColor: T.glassModal,
              borderColor: T.borderStrong,
            },
            shadow2,
            style,
          ]}
        >
          {(title || onClose) && (
            <View style={styles.modalHeader}>
              <View style={styles.modalTitles}>
                {title ? (
                  <Text style={[styles.modalTitle, { color: T.text }]}>
                    {title}
                  </Text>
                ) : null}
                {subtitle ? (
                  <Text style={[styles.modalSubtitle, { color: T.text2 }]} numberOfLines={3}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              {onClose ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('btnClose')}
                  onPress={onClose}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.closeBtn,
                    { borderColor: T.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.closeGlyph, { color: T.text2 }]}>×</Text>
                </Pressable>
              ) : null}
            </View>
          )}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalBody}>{children}</ScrollView>
          {footer ? <View style={styles.modalFooter}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    position: 'relative',
  },
  sheen: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.10)',
  },
  pressed: {
    opacity: 0.72,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  buttonIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLabel: {
    flexShrink: 1,
    fontFamily: F.semibold,
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  primaryLabel: {
    fontFamily: F.bold,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: V13_RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 6,
  },
  badgeIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -1,
  },
  badgeLabel: {
    flexShrink: 1,
    fontSize: 11,
    fontFamily: F.semibold,
    letterSpacing: 0.3,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 14,
    borderRadius: V13_RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  pillLabel: {
    flexShrink: 1,
    fontSize: 13,
    fontFamily: F.semibold,
  },
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: V13_SPACE.lg,
  },
  modalPanel: {
    maxHeight: '100%',
    width: '100%',
    maxWidth: 520,
    borderRadius: V13_RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: V13_SPACE.lg,
    gap: V13_SPACE.md,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: V13_SPACE.sm,
  },
  modalTitles: {
    flex: 1,
    gap: 2,
  },
  modalTitle: {
    fontSize: 17,
    fontFamily: F.bold,
  },
  modalSubtitle: {
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  closeBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: V13_RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 18,
    lineHeight: 20,
    fontFamily: F.semibold,
  },
  modalBody: {
    gap: V13_SPACE.sm,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: V13_SPACE.sm,
    flexWrap: 'wrap',
  },
});
