import { Text, type TextProps, type TextStyle } from 'react-native';

import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

type Variant = 'h1' | 'h2' | 'h3' | 'body' | 'bodyBold' | 'small' | 'smallBold' | 'label' | 'num' | 'numLg';

const V: Record<Variant, TextStyle> = {
  h1: { fontFamily: F.bold, fontSize: 26, lineHeight: 38 },
  h2: { fontFamily: F.bold, fontSize: 21, lineHeight: 32 },
  h3: { fontFamily: F.semibold, fontSize: 17, lineHeight: 26 },
  body: { fontFamily: F.regular, fontSize: 16, lineHeight: 26 },
  bodyBold: { fontFamily: F.semibold, fontSize: 16, lineHeight: 26 },
  small: { fontFamily: F.regular, fontSize: 14, lineHeight: 22 },
  smallBold: { fontFamily: F.semibold, fontSize: 14, lineHeight: 22 },
  label: { fontFamily: F.semibold, fontSize: 13, lineHeight: 20 },
  num: { fontFamily: F.num, fontSize: 14, fontVariant: ['tabular-nums'] },
  numLg: { fontFamily: F.numBold, fontSize: 22, fontVariant: ['tabular-nums'] },
};

export type TProps = TextProps & { v?: Variant; color?: string; muted?: boolean; center?: boolean };

/** All text in the app goes through T so Thai renders in Noto Sans Thai Looped. */
export function T({ v = 'body', color, muted, center, style, ...rest }: TProps) {
  const { C } = useTheme();
  return (
    <Text
      {...rest}
      style={[V[v], { color: color ?? (muted ? C.muted : C.ink) }, center && { textAlign: 'center' }, style]}
    />
  );
}
