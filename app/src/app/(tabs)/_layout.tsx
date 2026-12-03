import { router, Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileAvatar } from '@/components/account/profile-avatar';
import { Icon, type IconName } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { useStore } from '@/state/store';
import { RAIL_W, SIDEBAR_W } from '@/theme/layout';
import { C, F, R, S, TOUCH } from '@/theme/tokens';

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'หน้าหลัก', icon: 'home' },
  { name: 'projects', title: 'โปรเจกต์', icon: 'folder' },
  { name: 'explore', title: 'ชุมชน', icon: 'compass' },
  { name: 'account', title: 'การตั้งค่า', icon: 'settings' },
];

type SidebarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

function IconRail({ state, emitter, navigateToTab, insets, fontScale }: SidebarProps & { fontScale: number }) {
  const user = useStore((s) => s.user);
  const tabMinH = Math.max(56, Math.round(56 * fontScale));

  return (
    <View style={[styles.rail, {
      paddingTop: insets.top + S.lg,
      paddingBottom: insets.bottom + S.sm,
      paddingLeft: insets.left + S.xs,
    }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={user ? 'จัดการบัญชี' : 'เข้าสู่ระบบ'}
        onPress={() => router.push('/sign-in')}
        style={({ pressed }) => [styles.railAvatar, pressed && styles.selected]}>
        <ProfileAvatar user={user} size={32} />
      </Pressable>
      <View role="tablist" style={styles.railTabs}>
        {state.routes.map((route, index) => {
          const tab = TABS.find((item) => item.name === route.name);
          if (!tab) return null;
          const selected = index === state.index;
          const color = selected ? C.primaryInk : C.muted;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              aria-selected={selected}
              style={[styles.railTab, { minHeight: tabMinH }, selected && styles.selected]}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!selected && !event.defaultPrevented) navigateToTab(route.key);
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}>
              <Icon name={tab.icon} color={color} />
              <T v="label" color={color} style={styles.railLabel} numberOfLines={1}>{tab.title}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Sidebar({ state, emitter, navigateToTab, insets }: SidebarProps) {
  const user = useStore((s) => s.user);

  return (
    <View style={[styles.sidebar, {
      paddingTop: insets.top + S.lg, paddingBottom: insets.bottom + S.sm, paddingLeft: insets.left + S.sm,
    }]}>
      <View style={styles.brand}>
        <Icon name="music" size={20} color={C.primaryInk} />
        <T v="h3">Melodify</T>
      </View>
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
  const { isCompact, isMedium, fontScale } = useLayout();
  const { bottom } = useSafeAreaInsets();

  return (
    <Tabs
      tabBar={isCompact ? undefined : (props) => isMedium ? <IconRail {...props} fontScale={fontScale} /> : <Sidebar {...props} />}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.primaryInk,
        tabBarInactiveTintColor: C.muted,
        tabBarPosition: isCompact ? 'bottom' : 'left',
        tabBarStyle: isCompact ? [styles.bottomBar, { minHeight: 64 + bottom }] : undefined,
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
  rail: { width: RAIL_W, flexShrink: 0, backgroundColor: C.surface, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: C.line, paddingRight: S.xs, alignItems: 'center' },
  railAvatar: { width: TOUCH, height: TOUCH, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center' },
  railTabs: { marginTop: S.lg, gap: S.xs, alignSelf: 'stretch' },
  railTab: { paddingVertical: S.xs, paddingHorizontal: S.xs, alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: R.md },
  railLabel: { fontSize: 12, lineHeight: 16, textAlign: 'center' },
  sidebar: { width: SIDEBAR_W, flexShrink: 0, backgroundColor: C.surface, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: C.line, paddingRight: S.sm },
  brand: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingHorizontal: S.sm, marginBottom: S.md },
  profile: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: S.sm, padding: S.sm, borderRadius: R.md, backgroundColor: C.bg },
  profileText: { flex: 1, minWidth: 0 },
  tabs: { marginTop: S.lg, gap: S.xs },
  tab: { minHeight: 48, paddingHorizontal: S.md, flexDirection: 'row', alignItems: 'center', gap: S.sm, borderRadius: R.md },
  selected: { backgroundColor: C.primarySoft },
  bottomBar: { backgroundColor: C.surface, borderTopColor: C.line, paddingTop: 6 },
  bottomLabel: { fontFamily: F.semibold, fontSize: 12 },
});
