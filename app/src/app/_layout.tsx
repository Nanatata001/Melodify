import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { NotoSansThaiLooped_400Regular } from '@expo-google-fonts/noto-sans-thai-looped/400Regular';
import { NotoSansThaiLooped_600SemiBold } from '@expo-google-fonts/noto-sans-thai-looped/600SemiBold';
import { NotoSansThaiLooped_700Bold } from '@expo-google-fonts/noto-sans-thai-looped/700Bold';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DialogHost, showAlert } from '@/components/ui/dialog';
import { warmUpServer } from '@/lib/api';
import { hydrateState } from '@/state/store';
import { useTheme } from '@/theme/use-theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const { C, isDark, scheme } = useTheme();
  const [restored, setRestored] = useState(false);
  const [loaded, error] = useFonts({
    NotoSansThaiLooped_400Regular, NotoSansThaiLooped_600SemiBold, NotoSansThaiLooped_700Bold, Inter_600SemiBold, Inter_700Bold,
  });

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: isDark,
      colors: {
        ...base.colors,
        background: C.bg,
        card: C.surface,
        text: C.ink,
        border: C.line,
        primary: C.primary,
      },
    };
  }, [C, isDark]);

  useEffect(() => {
    warmUpServer();
    hydrateState().catch(() => {
      const message = 'อ่านงานที่บันทึกไว้ไม่ได้ กรุณาตรวจพื้นที่จัดเก็บก่อนใช้งานต่อ';
      showAlert({ title: 'เปิดงานไม่สำเร็จ', message, tone: 'danger' });
    }).finally(() => setRestored(true));
  }, []);

  useEffect(() => {
    if ((loaded || error) && restored) SplashScreen.hideAsync();
  }, [loaded, error, restored]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      SystemUI.setBackgroundColorAsync(C.bg).catch(() => {});
    }
  }, [C.bg]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.dataset.theme = scheme;
    document.documentElement.style.colorScheme = scheme;
    document.body.style.backgroundColor = C.bg;
    if (!document.getElementById('melodify-theme-transition')) {
      const style = document.createElement('style');
      style.id = 'melodify-theme-transition';
      style.textContent = [
        'html, body, #root, #root > div { transition: background-color 180ms ease, color 180ms ease, border-color 180ms ease; }',
        '@media (prefers-reduced-motion: reduce) { html, body, #root, #root > div { transition: none !important; } }',
      ].join('\n');
      document.head.appendChild(style);
    }
  }, [C.bg, scheme]);

  if ((!loaded && !error) || !restored) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider value={navTheme}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'slide_from_right' }} />
        <DialogHost />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
