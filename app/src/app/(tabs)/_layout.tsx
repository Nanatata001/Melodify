import { router, Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileAvatar } from '@/components/account/profile-avatar';
import { Icon, type IconName } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import { useStore } from '@/state/store';
import { SIDEBAR_MIN_WIDTH } from '@/theme/layout';
import { C, F, R, S } from '@/theme/tokens';

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'หน้าหลัก', icon: 'home' },
  { name: 'projects', title: 'โปรเจกต์', icon: 'folder' },
  { name: 'explore', title: 'ชุมชน', icon: 'compass' },
  { name: 'account', title: 'การตั้งค่า', icon: 'settings' },
];

type SidebarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

function Sidebar({ state, emitter, navigateToTab, insets }: SidebarProps) {
  const user = useStore((s) => s.user);

  return (
    <View style={[styles.sidebar, {
      paddingTop: insets.top + S.lg, paddingBottom: insets.bottom + S.sm, paddingLeft: insets.left + S.sm,
    }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={user ? `จัดการบัญชี ${user.name}` : 'เข้าสู่ระบบ'}
        onPress={() => router.push('/sign-in')} style={({ pressed }) => [styles.profile, pressed && styles.selected]}>
        <ProfileAvatar user={user} size={36} />
        <View style={styles.profileText}>
          <T v="bodyBold" numberOfLines={1}>{user?.name ?? 'เข้าสู่ระบบ'}</T>
          <T v="small" muted numberOfLines={1}>{user ? 'จัดการบัญชี' : 'ด้วยบัญชี Google'}</T>
        </View>
        <Icon name="right" size={15} color={C.muted} />
      </Pressable>
      <View role="tablist" style={styles.tabs}>
        {state.routes.map((route, index) => {
          const tab = TABS.find((item) => item.name === route.name);
          if (!tab) return null;
          const selected = index === state.index;
          const color = selected ? C.primaryInk : C.muted;
          return (
            <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected}
              style={[styles.tab, selected && styles.selected]}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!selected && !event.defaultPrevented) navigateToTab(route.key);
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}>
              <Icon name={tab.icon} color={color} />
              <T v="bodyBold" color={color}>{tab.title}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const sidebar = width >= SIDEBAR_MIN_WIDTH;

  return (
    <Tabs
      tabBar={sidebar ? (props) => <Sidebar {...props} /> : undefined}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.primaryInk,
        tabBarInactiveTintColor: C.muted,
        tabBarPosition: sidebar ? 'left' : 'bottom',
        tabBarStyle: sidebar ? undefined : [styles.bottomBar, { height: 64 + bottom }],
        tabBarLabelStyle: styles.bottomLabel,
        sceneStyle: { backgroundColor: C.bg },
      }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name}
          options={{ title: t.title, tabBarIcon: ({ color }) => <Icon name={t.icon} color={String(color)} /> }} />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  sidebar: { width: 208, flexShrink: 0, backgroundColor: C.surface, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: C.line, paddingRight: S.sm },
  profile: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: S.sm, padding: S.sm, borderRadius: R.md, backgroundColor: C.bg },
  profileText: { flex: 1, minWidth: 0 },
  tabs: { marginTop: S.lg, gap: S.xs },
  tab: { minHeight: 48, paddingHorizontal: S.md, flexDirection: 'row', alignItems: 'center', gap: S.sm, borderRadius: R.md },
  selected: { backgroundColor: C.primarySoft },
  bottomBar: { backgroundColor: C.surface, borderTopColor: C.line, paddingTop: 6 },
  bottomLabel: { fontFamily: F.semibold, fontSize: 12 },
});
