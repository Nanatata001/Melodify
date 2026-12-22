import Svg, { Circle, Ellipse, G, Path } from 'react-native-svg';

import { V13_DARK as T } from '@/theme/v13-tokens';

import { decorative } from './icon';

export type Mood = 'happy' | 'oops' | 'idle';

/** "น้องดีด": an eighth note with a face. `oops` adds a sweat drop for error and waiting states. */
export function Mascot({ size = 72, mood = 'idle' }: { size?: number; mood?: Mood }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 96 96" {...decorative}>
      <G>
        <Path d="M66 63V15" stroke={T.text2} strokeWidth={6} strokeLinecap="round" fill="none" />
        <Path d="M66 14c3 9 17 11 16 26-.4 5-3 8.5-5.5 10.5 1.5-8-3-15.5-10.5-17.5z" fill={T.accentHover} />
        <Ellipse cx={45} cy={68} rx={24} ry={18.5} transform="rotate(-16 45 68)" fill={T.accent} />
        <Ellipse cx={38} cy={60} rx={9} ry={4.5} transform="rotate(-20 38 60)" fill="#fff" opacity={0.18} />
        <Ellipse cx={37} cy={67} rx={3} ry={3.8} fill={T.accentInk} />
        <Ellipse cx={52} cy={64} rx={3} ry={3.8} fill={T.accentInk} />
        <Circle cx={38} cy={65.6} r={1.1} fill="#fff" />
        <Circle cx={53} cy={62.6} r={1.1} fill="#fff" />
        <Ellipse cx={30} cy={74} rx={4.2} ry={2.6} fill={T.warn} opacity={0.9} />
        <Ellipse cx={59} cy={70} rx={4.2} ry={2.6} fill={T.warn} opacity={0.9} />
        <Path d={mood === 'oops' ? 'M41 74q5 -3 10 0' : 'M41 72q5 4 10 0'} stroke={T.accentInk} strokeWidth={2.2} strokeLinecap="round" fill="none" />
        {mood === 'oops' ? <Path d="M73 46c2 3 3 4.5 3 6a3 3 0 0 1-6 0c0-1.5 1-3 3-6z" fill={T.text2} /> : null}
      </G>
      {mood === 'happy' ? (
        <G>
          <Path d="M80 18v-9l6-1.5v8" stroke={T.accentHover} strokeWidth={2} fill="none" strokeLinecap="round" />
          <Circle cx={78.5} cy={18.5} r={2.2} fill={T.accentHover} />
        </G>
      ) : null}
    </Svg>
  );
}
