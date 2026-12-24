import { SvgXml } from 'react-native-svg';

import { MELODY_LOGO_ART } from '@/lib/v13/melody-logo-art';

const XML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none">${MELODY_LOGO_ART}</svg>`;

export function MelodyLogo({ size = 34 }: { size?: number }) {
  return <SvgXml xml={XML} width={size} height={size} accessibilityLabel="Melody Studio" />;
}
