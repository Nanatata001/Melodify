import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { GoogleButton } from '@/components/account/google-button';
import { ProfileAvatar } from '@/components/account/profile-avatar';
import { Button } from '@/components/ui/button';
import { decorative, Icon } from '@/components/ui/icon';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { isLocalServerUrl } from '@/lib/api';
import { signIn, signOut, useStore } from '@/state/store';
import { C, R, S } from '@/theme/tokens';

export default function SignIn() {
  const { from, projectId } = useLocalSearchParams<{ from?: string; projectId?: string }>();
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [authError, setAuthError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  if (user && from === 'new') {
    return (
      <Screen contentStyle={styles.page}>
        <Card>
          <T v="h1" accessibilityRole="header">เข้าสู่ระบบแล้ว</T>
          <Button label="กลับไปถอดโน้ต" iconRight="right" onPress={() =>
            router.canGoBack() ? router.back() : router.replace({ pathname: '/new', params: projectId ? { projectId } : {} })
          } />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.page}>
      <Button label="กลับ" icon="left" kind="ghost" onPress={() => {
        if (router.canGoBack()) router.back();
        else router.replace('/');
      }} />
      {authError ? <Notice tone="err">ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง</Notice> : null}
      {user ? (
        <Card>
          <Row gap={S.md}>
            <ProfileAvatar user={user} size={56} />
            <View style={{ flex: 1 }}>
              <T v="h3">{user.name}</T>
              <T v="small" muted>{user.email}</T>
            </View>
          </Row>
          <Button label="ออกจากระบบ" kind="ghost" busy={signingOut} disabled={signingOut} onPress={async () => {
            setSigningOut(true);
            setAuthError(false);
            try { await signOut(); } catch { setAuthError(true); } finally { setSigningOut(false); }
          }} />
          <T v="small" muted>ออกจากระบบไม่ลบงานของคุณ เข้าสู่ระบบใหม่เมื่อไรก็ได้</T>
        </Card>
      ) : (
        <Card style={styles.login}>
          <Stack gap={S.sm}>
            <View style={styles.appIcon} {...decorative}><Icon name="music" color={C.primaryInk} size={21} /></View>
            <T v="h1" accessibilityRole="header" style={styles.title}>เข้าสู่ระบบ Melodify</T>
            <T v="small" muted>{serverBase && !isLocalServerUrl(serverBase) && (Platform.OS === 'web' || Platform.OS === 'android')
              ? 'ใช้บัญชี Google เดิมเพื่อเข้าสู่ระบบหรือสมัครครั้งแรก'
              : 'เลือกวิธีเข้าใช้งานเพื่อเริ่มถอดเสียงเป็นโน้ตไทย'}</T>
          </Stack>
          {serverBase && !isLocalServerUrl(serverBase) && (Platform.OS === 'web' || Platform.OS === 'android') ? <GoogleButton key={serverBase} /> : (
            <Button label={serverBase ? 'เชื่อมต่อบัญชีทดสอบ' : 'เข้าโหมดสาธิต'} icon="user" block onPress={() => { void signIn(); }} />
          )}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { maxWidth: 540, paddingTop: S.xl, gap: S.lg },
  login: { padding: S.xl, gap: S.xl, borderRadius: R.lg },
  title: { fontSize: 27, lineHeight: 38 },
  appIcon: { width: 38, height: 38, borderRadius: R.sm, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: S.xs },
});
