import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { NotoSansThaiLooped_400Regular } from '@expo-google-fonts/noto-sans-thai-looped/400Regular';
import { NotoSansThaiLooped_600SemiBold } from '@expo-google-fonts/noto-sans-thai-looped/600SemiBold';
import { NotoSansThaiLooped_700Bold } from '@expo-google-fonts/noto-sans-thai-looped/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { C } from '@/theme/tokens';
import { warmUpServer } from '@/lib/api';
import { hydrateState } from '@/state/store';
import { Alert, Platform } from 'react-native';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [restored, setRestored] = useState(false);
  const [loaded, error] = useFonts({
    NotoSansThaiLooped_400Regular, NotoSansThaiLooped_600SemiBold, NotoSansThaiLooped_700Bold, Inter_600SemiBold, Inter_700Bold,
  });
  useEffect(() => {
    warmUpServer();
    hydrateState().catch(() => {
      const message = 'อ่านงานที่บันทึกไว้ไม่ได้ กรุณาตรวจพื้นที่จัดเก็บก่อนใช้งานต่อ';
      if (Platform.OS === 'web') window.alert(message); else Alert.alert('เปิดงานไม่สำเร็จ', message);
    }).finally(() => setRestored(true));
  }, []);
  useEffect(() => {
    if ((loaded || error) && restored) SplashScreen.hideAsync();
  }, [loaded, error, restored]);
  if ((!loaded && !error) || !restored) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'slide_from_right' }} />
    </SafeAreaProvider>
  );
}
