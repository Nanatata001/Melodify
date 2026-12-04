import { Platform } from 'react-native';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

import { ICONS, type IconName, type Shape } from './icon-data';

export type { IconName };

/** Hide decorative SVG from screen readers on every platform (web needs aria-hidden, not RN props). */
export const decorative = Platform.OS === 'web'
  ? ({ 'aria-hidden': true } as const)
  : ({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const);

const EL = { path: Path, circle: Circle, rect: Rect, ellipse: Ellipse } as const;

/** Line icon from the prototype set: 24px grid, 1.8 stroke, round caps. Decorative by default.
 * `color` is required so icons always follow the active (light/dark) theme. */
export function Icon({ name, size = 22, color, strokeWidth = 1.8 }: { name: IconName; size?: number; color: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" {...decorative}>
      {(ICONS[name] as readonly Shape[]).map(([tag, attrs], i) => {
        const Comp = EL[tag] as unknown as React.ComponentType<Record<string, string | number>>;
        return <Comp key={i} {...attrs} />;
      })}
    </Svg>
  );
}
