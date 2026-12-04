import { TextInput, type TextInputProps } from 'react-native';

import { F, R, S, TOUCH, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

/** Single-line text input in the app's style (44px, visible border). */
export function TextField({ style, ...rest }: TextInputProps) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return <TextInput placeholderTextColor={C.muted} {...rest} style={[styles.input, style]} />;
}

const makeStyles = (C: Colors) => ({
  input: {
    minHeight: TOUCH, borderRadius: R.md, borderWidth: 1.5, borderColor: C.lineInput, backgroundColor: C.surface,
    paddingHorizontal: S.md, fontFamily: F.regular, fontSize: 16, color: C.ink,
  },
});
