// shortcut: Liquid Glass is iOS-26-native only; tests render the plain-View fallback the app uses everywhere else.
import { View } from 'react-native';

export const GlassView = View;
export const isGlassEffectAPIAvailable = () => false;
