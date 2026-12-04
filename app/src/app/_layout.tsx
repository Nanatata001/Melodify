import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { NotoSansThaiLooped_400Regular } from '@expo-google-fonts/noto-sans-thai-looped/400Regular';
import { NotoSansThaiLooped_600SemiBold } from '@expo-google-fonts/noto-sans-thai-looped/600SemiBold';
import { NotoSansThaiLooped_700Bold } from '@expo-google-fonts/noto-sans-thai-looped/700Bold';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo, useState } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { DialogHost, showAlert } from '@/components/ui/dialog';
import { Card, Stack as VStack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { warmUpServer } from '@/lib/api';
import { hydrateState } from '@/state/store';
import { S } from '@/theme/tokens';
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

const CHUNK_RELOAD_KEY = 'melodify_chunk_reload_at';

function isChunkError(err: Error): boolean {
  return err.name === 'AsyncRequireError' || err.name === 'ChunkLoadError' || /Loading (?:module|chunk).*failed/i.test(err.message);
}

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { C } = useTheme();
  const chunk = isChunkError(error);

  useEffect(() => {
    if (!chunk || Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
      const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
      if (Date.now() - last > 15_000) {
        window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
        window.location.reload();
      }
    } catch {}
  }, [chunk]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', alignItems: 'center', padding: S.lg }}>
      <Card style={{ width: '100%', maxWidth: 420 }}>
        <VStack gap={S.md}>
          <T v="h3">{chunk ? 'หน้าเว็บอัปเดตหรือการเชื่อมต่อสะดุด' : 'เกิดข้อผิดพลาดระหว่างเปิดหน้า'}</T>
          <T v="small" muted>
            {chunk
              ? 'กำลังโหลดไฟล์หน้าใหม่ไม่สำเร็จ (อาจมีการอัปเดตเวอร์ชันใหม่หรือเน็ตสะดุดชั่วคราว) กดโหลดหน้านี้ใหม่ได้เลย'
              : error.message || 'กรุณาลองโหลดหน้านี้อีกครั้ง'}
          </T>
          <VStack gap={S.sm}>
            <Button
              label="โหลดหน้านี้ใหม่"
              icon="redo"
              onPress={() => {
                if (chunk && Platform.OS === 'web' && typeof window !== 'undefined') {
                  window.location.reload();
                  return;
                }
                void retry();
              }}
            />
            <Button label="กลับหน้าหลัก" kind="ghost" icon="home" onPress={() => router.replace('/')} />
          </VStack>
        </VStack>
      </Card>
    </View>
  );
}
