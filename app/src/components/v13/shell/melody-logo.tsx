import { SvgXml } from 'react-native-svg';

// Same artwork as app/assets/images/melody-logo.svg (friend's v1.3 design), inlined so no SVG transformer is needed.
const XML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none">
<rect x="4" y="4" width="112" height="112" rx="26" fill="#14171E" stroke="#2C3240" stroke-width="2.5"/>
<g stroke="#CFA355" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.72">
<path d="M84 34 L96 22 C99 19 102 19 104 17"/><line x1="87" y1="25" x2="91" y2="29"/><line x1="91" y1="21" x2="95" y2="25"/>
<circle cx="85.5" cy="23.5" r="1.6" fill="#CFA355"/><circle cx="96.5" cy="26.5" r="1.6" fill="#CFA355"/><circle cx="89.5" cy="19.5" r="1.6" fill="#CFA355"/></g>
<path d="M60 49 C56 42 56 34 61 28 C64 24 68 20 71 16 C70 23 68 28 65 32 C68 31 71 33 70 37 C68 41 64 43 62 49 Z" fill="#CFA355" opacity="0.9"/>
<path d="M55 46 C51 42 50 37 52 33 C54 37 56 40 57 45 Z" fill="#CFA355" opacity="0.58"/>
<path d="M26 88 C19 85 16 77 18 69 C20 64 18 59 15 55 C22 59 25 66 23 74 C22 79 24 83 27 85 Z" fill="#CFA355" opacity="0.55"/>
<path d="M31 89 V33 L60 63 L85 37 V84" stroke="#E5C07B" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M85 41 C95 47 101 57 98 69 C96 61 91 55 85 52" stroke="#CFA355" stroke-width="4.2" stroke-linecap="round" fill="none"/>
<ellipse cx="77" cy="88" rx="11.5" ry="8.5" transform="rotate(-18 77 88)" fill="#E5C07B"/>
<g fill="#CFA355" opacity="0.78"><rect x="44" y="75" width="3.2" height="14" rx="1.6"/><rect x="50" y="68" width="3.2" height="21" rx="1.6"/>
<rect x="56" y="73" width="3.2" height="16" rx="1.6"/><rect x="62" y="77" width="3.2" height="12" rx="1.6"/><rect x="68" y="70" width="3.2" height="19" rx="1.6"/></g>
</svg>`;

export function MelodyLogo({ size = 34 }: { size?: number }) {
  return <SvgXml xml={XML} width={size} height={size} accessibilityLabel="Melody Studio" />;
}
