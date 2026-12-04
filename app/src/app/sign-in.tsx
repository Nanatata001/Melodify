import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { GoogleButton } from '@/components/account/google-button';
import { ProfileAvatar } from '@/components/account/profile-avatar';
import { Button } from '@/components/ui/button';
import { decorative, Icon } from '@/components/ui/icon';
import { Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { isLocalServerUrl } from '@/lib/api';
import { signIn, signOut, useStore } from '@/state/store';
import { R, S } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function resolveReturnTarget(from?: string, projectId?: string): Href | null {
  if (!from) return null;
  if (from === 'new' || from === '/new') {
    return projectId ? { pathname: '/new', params: { projectId } } : '/new';
  }
  if (from.startsWith('/') && !from.startsWith('//')) {
    return from as Href;
  }
  return null;
}

export default function SignIn() {
  const { C } = useTheme();
  const styles = useThemedStyles((colors) => ({
    root: { flex: 1, backgroundColor: colors.bg },
    page: { paddingTop: S.xl, gap: S.lg },
    login: { padding: S.xl, gap: S.xl, borderRadius: R.lg },
    title: { fontSize: 27, lineHeight: 38 },
    appIcon: { width: 38, height: 38, borderRadius: R.sm, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: S.xs },
  }));
  const { from, projectId } = useLocalSearchParams<{ from?: string; projectId?: string }>();
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [authError, setAuthError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const returnTarget = resolveReturnTarget(from, projectId);
  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (returnTarget) {
      router.replace(returnTarget);
      return;
    }
    router.replace('/');
  };

  if (user && returnTarget) {
    const isNew = from === 'new' || from === '/new';
    return (
      <View style={styles.root}>
        <TopBar safeTop title="จัดการบัญชี" maxWidth={540} onBack={goBack} />
        <Screen edges={[]} maxWidth={540} contentStyle={styles.page}>
          <Card>
            <T v="h1" accessibilityRole="header">เข้าสู่ระบบแล้ว</T>
            <Button label={isNew ? 'กลับไปถอดโน้ต' : 'กลับไปหน้าเดิม'} iconRight="right" onPress={goBack} />
          </Card>
        </Screen>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <TopBar safeTop title={user ? 'จัดการบัญชี' : 'เข้าสู่ระบบ'} maxWidth={440} onBack={goBack} />
      <Screen edges={[]} maxWidth={440} contentStyle={styles.page}>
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
              <Button label={serverBase ? 'เชื่อมต่อบัญชีทดสอบ' : 'เข้าโหมดสาธิต'} icon="user" block busy={signingIn} disabled={signingIn} onPress={async () => {
                setSigningIn(true);
                try { await signIn(); } finally { setSigningIn(false); }
              }} />
            )}
          </Card>
        )}
      </Screen>
    </View>
  );
}
