import { StyleSheet, TextInput, type TextInputProps } from 'react-native';

import { C, F, R, S, TOUCH } from '@/theme/tokens';

/** Single-line text input in the app's style (44px, visible border). */
export function TextField({ style, ...rest }: TextInputProps) {
  return <TextInput placeholderTextColor={C.muted} {...rest} style={[styles.input, style]} />;
}

const styles = StyleSheet.create({
  input: {
    minHeight: TOUCH, borderRadius: R.md, borderWidth: 1.5, borderColor: C.lineInput, backgroundColor: C.surface,
    paddingHorizontal: S.md, fontFamily: F.regular, fontSize: 16, color: C.ink,
  },
});
