import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { router, Tabs, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import type { ComponentProps, ComponentRef, Ref } from 'react';
import { Animated, AppState, Modal, ScrollView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileAvatar } from '@/components/account/profile-avatar';
import { Icon, type IconName } from '@/components/ui/icon';
import { useReducedMotion } from '@/components/ui/motion';
import { HomeTour, tourTarget } from '@/components/v13/home/home-tour';
import { ErrorScreen } from '@/components/v13/shell/error-screen';
import { MelodyLogo } from '@/components/v13/shell/melody-logo';
import { PageLoading } from '@/components/v13/shell/page-loading';
import { openV13Upload } from '@/components/v13/shell/upload-bus';
import { useLayout } from '@/hooks/use-layout';
import { panicStopV13, useV13Shortcuts } from '@/hooks/use-v13-shortcuts';
import { subscribeApiSession } from '@/lib/api';
import { resumePendingTranscriptions } from '@/lib/v13/clip-transcription';
import { LANG_LABELS, SUPPORTED_LANGS, useI18n } from '@/lib/v13/i18n';
import { isCloudBehind, keepUnsavedProject, loadV13Workspace, saveV13Workspace, subscribeCloudBehind } from '@/lib/v13/storage';
import { createV13ScreenGate, getV13State, subscribeV13, useV13Store, V13ScreenGate } from '@/state/v13-store';
import { useStore } from '@/state/store';
import { F, shadowsFor } from '@/theme/tokens';
import { V13_DARK as G, V13_GOLD_AURA } from '@/theme/v13-tokens';

/** Friend's v1.3 "Apple Glass" shell: top bar with 4 workspace tabs + bottom status bar. Settings lives behind the gear. */
const TABS: { name: string; key: string; icon: IconName }[] = [
  { name: 'index', key: 'navHome', icon: 'home' },
  { name: 'studio', key: 'navStudio', icon: 'headphones' },
  { name: 'score', key: 'navScore', icon: 'music' },
  { name: 'publish', key: 'navPublish', icon: 'download' },
];

type BarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];
type PressState = { pressed: boolean; hovered?: boolean };

/** Phones (< 768) get the workspace tabs in a bottom bar; wider windows, and a phone on its side, keep them in the top bar. */
const PHONE_MAX = 768;

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function TopBar({ state, emitter, navigateToTab, insets }: BarProps) {
  const { t, lang, setLang } = useI18n();
  const { isCompact, isSideways, width } = useLayout();
  const small = isCompact || isSideways;
  // Tabs share the first row when everything fits (friend's desktop layout), or when there is no height for a second one.
  const inline = width >= 1200 || isSideways;
  const phone = width < PHONE_MAX && !isSideways;
  const user = useStore((s) => s.user);
  const [menuOpen, setMenuOpen] = useState(false);
  const save = useSaveState();
  const behind = useSyncExternalStore(subscribeCloudBehind, isCloudBehind, isCloudBehind);
  // Stop-all only while something plays: idle, it is a mystery square crowding the phone bar.
  const playing = useV13Store((st) => st.transport.playing);
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const pill = useRef<ComponentRef<typeof View>>(null);

  const nav = (
    <View role="tablist" style={[s.nav, !inline && s.navCompact, isSideways && s.navLow]}>
      <NavPill ref={pill} box={boxes[state.routes[state.index]?.key]} />
      {state.routes.map((route, index) => {
        const tab = TABS.find((x) => x.name === route.name);
        if (!tab) return null;
        const selected = index === state.index;
        return (
          <Pressable key={route.key} ref={tourTarget(route.name)} accessibilityRole="tab"
            onLayout={(e) => { const { x, width: w } = e.nativeEvent.layout; setBoxes((b) => (b[route.key]?.x === x && b[route.key]?.w === w ? b : { ...b, [route.key]: { x, w } })); }} accessibilityState={{ selected }} aria-selected={selected}
            style={({ hovered }: PressState) => [s.tab, small && s.tabCompact, !selected && hovered && s.tabHover]}
            onPress={(ev) => {
              const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (selected || e.defaultPrevented) return;
              if (Platform.OS !== 'web') { navigateToTab(route.key); return; }
              // Move the pill straight in the DOM so its transition starts now, not after the next screen's render;
              // the screen switch waits two frames so the first frame of the slide paints.
              slidePill(pill.current, ev.currentTarget);
              requestAnimationFrame(() => requestAnimationFrame(() => navigateToTab(route.key)));
            }}>
            {!small && <Icon name={tab.icon} size={15} color={selected ? G.text : G.text2} />}
            <Text numberOfLines={1} style={[s.tabText, selected && s.tabTextOn]}>{tab.key === 'navScore' ? t('navScoreShort', 'โน้ต') : t(tab.key)}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View style={[s.bar, { paddingTop: insets.top + 8, paddingLeft: insets.left + (small ? 12 : 16), paddingRight: insets.right + (small ? 12 : 16) }, isSideways && { paddingTop: insets.top + 2, paddingBottom: 2 }]}>
      <View style={[s.row, small && { gap: 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Melodify" onPress={() => router.navigate('/')} style={s.brand}>
          <MelodyLogo size={34} />
          <View>
            {width >= 400 && !isSideways && <Text style={s.brandName}>Melodify</Text>}
            {!small && <Text style={s.brandSub}>{t('brandSub')}</Text>}
          </View>
        </Pressable>
        {inline && nav}
        <View style={[s.right, small && { gap: 5 }]}>
          <Pressable ref={tourTarget('upload')} accessibilityRole="button" accessibilityLabel={t('btnUploadTop')} onPress={openV13Upload} style={({ hovered }: PressState) => [s.cta, small && { paddingHorizontal: 10, minWidth: 40, minHeight: 40, justifyContent: 'center' }, hovered && { backgroundColor: G.accentHover }]}>
            <Icon name="upload" size={15} color={G.accentInk} />
            {width >= 360 && <Text style={[s.ctaText, small && { fontSize: 12 }]}>{t('btnUploadTop')}</Text>}
          </Pressable>
          {save && width >= 1200 && (
            <View role="status" aria-live="polite" style={[s.savePill, behind && s.savePillWarn, !save.ok && s.savePillBad]}>
              <Text style={[s.saveText, behind && { color: G.warn }, !save.ok && { color: G.danger }]}>
                {!save.ok ? `! ${t('footerSaveFailed')}` : behind ? `! ${t('footerCloudBehind')}` : `✓ ${t('footerSaved')} `}{save.ok && !behind && <Text style={s.mono}>{save.at}</Text>}
              </Text>
            </View>
          )}
          {playing && <IconBtn label={t('btnPanicStop')} onPress={panicStopV13} danger>
            <View style={s.stopGlyph} />
            {!small && <Text style={s.iconBtnText}>{t('btnPanicShort', 'หยุด')}</Text>}
          </IconBtn>}
          {/* One button for account, settings and language: three pills crowded the bar on phones. */}
          <View ref={tourTarget('menu')} collapsable={false}>
          <IconBtn label={user ? `${user.name} · ${t('accountMenu')}` : t('accountMenu')} onPress={() => setMenuOpen(true)}>
            {user ? <ProfileAvatar user={user} size={24} /> : <Icon name="user" size={15} color={G.text2} />}
            {!phone && !isSideways && user && <Text numberOfLines={1} style={[s.iconBtnText, { maxWidth: 120 }]}>{user.name}</Text>}
            <Icon name="down" size={12} color={G.text3} />
          </IconBtn>
          </View>
        </View>
      </View>
      {!inline && !phone && nav}

      <Modal accessibilityLabel={t('accountMenu')} visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable accessible={false} tabIndex={-1} style={StyleSheet.absoluteFill} onPress={() => setMenuOpen(false)} />
        <View style={[s.menu, { top: insets.top + 60 }]}>
          {user && (
            <View style={s.menuHead}>
              <ProfileAvatar user={user} size={36} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={s.menuText}>{user.name}</Text>
                {!!user.email && <Text numberOfLines={1} style={s.menuSub}>{user.email}</Text>}
              </View>
            </View>
          )}
          <MenuItem icon="user" label={user ? t('accountManageAccount') : t('btnLogin')}
            onPress={() => { setMenuOpen(false); router.push('/sign-in'); }} />
          <MenuItem icon="settings" label={t('btnSettings')}
            onPress={() => { setMenuOpen(false); router.navigate('/account'); }} />
          <Text style={s.menuLabel}>{t('settingsSecLanguage')}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={t('settingsSecLanguage')} style={s.langGrid}>
            {SUPPORTED_LANGS.map((code) => (
              <Pressable key={code} accessibilityRole="radio" aria-checked={code === lang} accessibilityState={{ checked: code === lang }}
                onPress={() => { setLang(code); setMenuOpen(false); }}
                style={({ hovered }: PressState) => [s.langItem, (code === lang || hovered) && { backgroundColor: G.accentSoft }]}>
                <Text numberOfLines={1} style={[s.menuText, code === lang && { color: G.accent }]}>{LANG_LABELS[code].label.replace(/ \(.*\)$/, '')}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </View>
  );
}

type Box = { x: number; w: number };

/** The selected-tab highlight, sliding between tabs instead of jumping. */
function NavPill({ box, ref }: { box?: Box; ref: Ref<ComponentRef<typeof View>> }) {
  return Platform.OS === 'web' ? <CssPill box={box} ref={ref} /> : <SpringPill box={box} />;
}

/** Web only: point the pill at a pressed tab element (both are DOM nodes under react-native-web). */
function slidePill(pill: unknown, tab: unknown) {
  if (!(pill instanceof HTMLElement) || !(tab instanceof HTMLElement)) return;
  pill.style.transform = `translateX(${tab.offsetLeft}px)`;
  pill.style.width = `${tab.offsetWidth}px`;
}

/**
 * Web: a CSS transform transition runs on the compositor, so a busy screen switch can't stutter it.
 * Always mounted (hidden until measured): a remounted element would jump instead of slide.
 */
function CssPill({ box, ref }: { box?: Box; ref: Ref<ComponentRef<typeof View>> }) {
  const reduce = useReducedMotion();
  // Keep the last measured spot while a tab is briefly unmeasured, so the pill never snaps back to 0.
  const [last, setLast] = useState(box);
  if (box && (box.x !== last?.x || box.w !== last?.w)) setLast(box);
  const at = box ?? last;
  const ease = 'cubic-bezier(0.22, 1.15, 0.36, 1)';
  return (
    <View ref={ref} pointerEvents="none" style={[s.tabOn, s.pill, {
      left: 0, width: at?.w ?? 0, opacity: at ? 1 : 0, transform: [{ translateX: at?.x ?? 0 }],
      ...(reduce || !at ? null : { transitionProperty: 'transform, width', transitionDuration: '320ms', transitionTimingFunction: ease, willChange: 'transform' }),
    } as object]} />
  );
}

function SpringPill({ box }: { box?: Box }) {
  const reduce = useReducedMotion();
  const [x] = useState(() => new Animated.Value(0));
  const [w] = useState(() => new Animated.Value(0));
  const [o] = useState(() => new Animated.Value(0));
  const placed = useRef(false);
  useEffect(() => {
    if (!box) return;
    if (!placed.current || reduce) {
      x.setValue(box.x);
      w.setValue(box.w);
      o.setValue(1);
      placed.current = true;
      return;
    }
    // width can't use the native driver; the bar is tiny, so JS-driven is fine.
    const spring = { useNativeDriver: false, speed: 18, bounciness: 6 };
    Animated.parallel([Animated.spring(x, { ...spring, toValue: box.x }), Animated.spring(w, { ...spring, toValue: box.w })]).start();
  }, [box, reduce, x, w, o]);
  return <Animated.View pointerEvents="none" style={[s.tabOn, s.pill, { left: x, width: w, opacity: o }]} />;
}

function BottomTabs() {
  const { t } = useI18n();
  const path = usePathname();
  const { left, right } = useSafeAreaInsets();
  const shown = path === '/' ? 'index' : path.replace(/^\//, '');
  // The tapped tab lights up at once; its screen, which can take a while to draw, opens two frames later.
  const [pressed, setPressed] = useState<{ name: string; from: string } | null>(null);
  if (pressed && pressed.from !== shown) setPressed(null); // arrived
  const current = pressed?.from === shown ? pressed.name : shown;
  const open = (name: string) => {
    const go = () => { router.navigate(name === 'index' ? '/' : (`/${name}` as '/studio')); };
    if (Platform.OS !== 'web') { go(); return; }
    setPressed({ name, from: shown });
    requestAnimationFrame(() => requestAnimationFrame(go));
  };
  return (
    <View role="tablist" style={[s.bottom, { paddingLeft: left, paddingRight: right }]}>
      {TABS.map((tab) => {
        const selected = tab.name === current;
        const color = selected ? G.accent : G.text2;
        return (
          <Pressable key={tab.name} ref={tourTarget(tab.name)} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected}
            onPress={() => { if (!selected) open(tab.name); }}
            style={s.bottomTab}>
            <Icon name={tab.icon} size={20} color={color} />
            <Text numberOfLines={1} style={[s.bottomText, { color }]}>{tab.key === 'navScore' ? t('navScoreShort', 'โน้ต') : t(tab.key)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function IconBtn({ label, onPress, danger, children }: { label: string; onPress: () => void; danger?: boolean; children: React.ReactNode }) {
  const { isCompact, isSideways } = useLayout();
  const small = isCompact || isSideways;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={small ? 5 : 4}
      style={({ hovered }: PressState) => [s.iconBtn, small && { minWidth: 40, minHeight: 40, paddingHorizontal: 0 }, hovered && { borderColor: danger ? G.danger : G.borderStrong }]}>
      {children}
    </Pressable>
  );
}

function MenuItem({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ hovered }: PressState) => [s.menuItem, hovered && { backgroundColor: G.accentSoft }]}>
      <Icon name={icon} size={15} color={G.text2} />
      <Text style={s.menuText}>{label}</Text>
    </Pressable>
  );
}

/** Result of the last autosave (below), shown in the top bar and status bar. A failure (e.g. storage full) stays red until a save succeeds. */
let saveState: { at: string; ok: boolean } | null = null;
const saveListeners = new Set<() => void>();
function markSave(ok: boolean) {
  saveState = { at: hhmm(new Date()), ok };
  saveListeners.forEach((l) => l());
}
function useSaveState() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    saveListeners.add(l);
    return () => { saveListeners.delete(l); };
  }, []);
  return saveState;
}

function StatusBar({ onShortcuts }: { onShortcuts: () => void }) {
  const { t } = useI18n();
  const { bottom } = useSafeAreaInsets();
  const save = useSaveState();
  const behind = useSyncExternalStore(subscribeCloudBehind, isCloudBehind, isCloudBehind);
  const { isCompact, isSideways } = useLayout();
  const wide = !isCompact && !isSideways; // phones have no keyboard for shortcuts
  const failed = Boolean(save && !save.ok);
  if (!wide && !failed && !behind) return null; // compact: idle bar is noise; keep it for a failed save
  return (
    <View style={[s.status, { paddingBottom: bottom + 6 }]}>
      <Text accessibilityLiveRegion="polite" style={[s.statusText, behind && { color: G.warn }, failed && { color: G.danger }]}>
        {failed ? `${t('footerReady')} · ${t('footerSaveFailed')}` : behind ? t('footerCloudBehindDetail') : t('footerReady')}
      </Text>
      {Platform.OS === 'web' && wide && (
        <Pressable accessibilityRole="button" onPress={onShortcuts} hitSlop={8} style={s.statusLinkArea}>
          <Text style={s.statusLink}>{t('btnShortcuts')}</Text>
        </Pressable>
      )}
    </View>
  );
}

// Only shortcuts the app really handles (use-v13-shortcuts.ts, Studio's useStudioKeys); Esc closes any modal via onRequestClose.
const SHORTCUTS: [string, string][] = [
  ['scSpace', 'Space'], ['scJkl', 'J / K / L'], ['scHomeEnd', 'Home / End'], ['scNudge', '← / →'], ['scEdges', '↑ / ↓'],
  ['scInOut', 'I / O'], ['scClearInOut', 'Ctrl + Shift + X'],
  ['scUndo', 'Ctrl + Z'], ['scRedo', 'Ctrl + Y'], ['scEsc', 'Esc'], ['scPanic', 'Shift + Esc'], ['scHelp', '?'],
];

function ShortcutsModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal accessibilityLabel={t('shortcutsTitle')} visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.modalScrim}>
        <Pressable accessible={false} tabIndex={-1} style={StyleSheet.absoluteFill} onPress={onClose} />
        <ScrollView style={s.modal}>
          <Text style={s.modalTitle}>{t('shortcutsTitle')}</Text>
          <Text style={s.modalSub}>{t('shortcutsSub')}</Text>
          {SHORTCUTS.map(([key, combo]) => (
            <View key={key} style={s.scRow}>
              <Text style={s.scLabel}>{t(key)}</Text>
              <Text style={[s.mono, s.scKey]}>{combo}</Text>
            </View>
          ))}
          <Pressable accessibilityRole="button" onPress={onClose} style={[s.cta, { minHeight: 44, alignSelf: 'flex-end', marginTop: 16 }]}>
            <Text style={s.ctaText}>{t('btnClose')}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

// Without react-native-screens on web, inactive tabs stay in the DOM and a11y tree; hide them.
function HideWhenBlurred({ children }: { children: React.ReactNode }) {
  const focused = useIsFocused();
  const [gate] = useState(createV13ScreenGate);
  useLayoutEffect(() => gate.setActive(focused), [gate, focused]);
  return (
    <V13ScreenGate.Provider value={gate}>
      <PageLoading style={{ display: focused ? 'flex' : 'none' }}>{children}</PageLoading>
    </V13ScreenGate.Provider>
  );
}

/** A page that cannot open keeps the bars and the other tabs around it. */
function TabError(props: ErrorBoundaryProps) {
  return <ErrorScreen {...props} shown={useIsFocused()} />;
}

export default function TabLayout() {
  const [helpOpen, setHelpOpen] = useState(false);
  const toggleHelp = useCallback(() => setHelpOpen((v) => !v), []);
  useV13Shortcuts(true, toggleHelp);
  const { width, isSideways } = useLayout();
  const phone = width < PHONE_MAX && !isSideways;
  const reduceMotion = useReducedMotion();
  const path = usePathname();
  // The tour waits for saved prefs, or it would flash for people who already closed it.
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    // Sessions are restored by the app store (real Google Sign-In only); no dev-login auto sign-in.
    void loadV13Workspace().then(resumePendingTranscriptions, () => undefined).finally(() => setLoaded(true));
    const unsubSession = subscribeApiSession(resumePendingTranscriptions);
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    if (web) window.addEventListener('online', resumePendingTranscriptions);
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    // Playback patches transport.currentTimeSec every 35 ms; only restart the timer when a persisted slice changed.
    const persisted = () => { const st = getV13State(); return [st.projects, st.activeProjectId, st.prefs, st.transport.masterVol]; };
    let last = persisted();
    let saved = last;
    const save = () => {
      if (saveTimer) clearTimeout(saveTimer);
      const saving = last;
      void saveV13Workspace().then(() => { saved = saving; markSave(true); }, () => markSave(false));
    };
    const unsub = subscribeV13(() => {
      const next = persisted();
      if (next.every((v, i) => v === last[i])) return;
      last = next;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 600);
    });
    // Closing, reloading or leaving the app does not wait for the timer, nor for a save that is still running.
    const leave = () => {
      if (last === saved) return;
      keepUnsavedProject();
      save();
    };
    const unsubApp = AppState.addEventListener('change', (state) => { if (state !== 'active') leave(); });
    if (web) window.addEventListener('pagehide', leave);
    return () => {
      unsub();
      unsubSession();
      unsubApp.remove();
      if (web) {
        window.removeEventListener('online', resumePendingTranscriptions);
        window.removeEventListener('pagehide', leave);
      }
      if (saveTimer) clearTimeout(saveTimer);
    };
  }, []);

  // Web: draw Studio, then Score, out of sight once Home is idle, so their first opening is as quick as the next ones.
  // Not router.prefetch: it upsets the browser history, and going back to Home then left the site.
  const [warm, setWarm] = useState<string[]>([]);
  useEffect(() => {
    if (Platform.OS !== 'web' || !loaded || warm.length === 2) return;
    const names = ['studio', 'score'];
    const timer = setInterval(() => {
      if (getV13State().transport.playing) return; // it would make the playhead stutter
      setWarm((done) => names.slice(0, done.length + 1));
    }, 1500);
    return () => clearInterval(timer);
  }, [loaded, warm.length]);

  return (
    <View style={s.root}>
      <Tabs
        tabBar={(props) => <TopBar {...props} />}
        screenOptions={{ headerShown: false, tabBarPosition: 'top', sceneStyle: { backgroundColor: G.bg }, animation: reduceMotion ? 'none' : 'fade' }}
        screenLayout={({ children }) => <HideWhenBlurred>{children}</HideWhenBlurred>} unstable_screenErrorBoundary={TabError}>
        {TABS.map((tab) => <Tabs.Screen key={tab.name} name={tab.name} options={{ lazy: !warm.includes(tab.name) }} />)}
        <Tabs.Screen name="account" />
      </Tabs>
      {phone && <BottomTabs />}
      <StatusBar onShortcuts={toggleHelp} />
      <ShortcutsModal visible={helpOpen} onClose={() => setHelpOpen(false)} />
      {loaded && path === '/' && <HomeTour />}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: G.bg },
  bar: { backgroundColor: G.glassBar, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: G.border, paddingBottom: 8, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 42 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 'auto', minHeight: 44 },
  brandName: { color: G.text, fontFamily: F.bold, fontSize: 15, lineHeight: 18 },
  brandSub: { color: G.text3, fontFamily: F.regular, fontSize: 11, lineHeight: 14 },
  nav: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 999, backgroundColor: G.glass1, borderWidth: StyleSheet.hairlineWidth, borderColor: G.border },
  navCompact: { alignSelf: 'stretch', justifyContent: 'space-between' },
  navLow: { flexGrow: 1, flexShrink: 1, maxWidth: 480, paddingVertical: 0 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 34, borderRadius: 999 },
  tabCompact: { flex: 1, justifyContent: 'center', paddingHorizontal: 6, minHeight: 44 },
  pill: { position: 'absolute', top: 4, bottom: 4, borderRadius: 999 },
  tabOn: { backgroundColor: G.glass3, borderWidth: StyleSheet.hairlineWidth, borderColor: G.borderStrong },
  tabHover: { backgroundColor: G.glass2 },
  tabText: { color: G.text2, fontFamily: F.semibold, fontSize: 13 },
  tabTextOn: { color: G.text, fontFamily: F.bold },
  bottom: { flexDirection: 'row', backgroundColor: G.glassBar, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: G.border },
  bottomTab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 6 },
  bottomText: { fontFamily: F.semibold, fontSize: 11 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 36, borderRadius: 999, backgroundColor: G.accent, ...V13_GOLD_AURA },
  ctaText: { color: G.accentInk, fontFamily: F.bold, fontSize: 13 },
  savePillBad: { backgroundColor: G.dangerSoft, borderColor: G.danger },
  savePillWarn: { backgroundColor: G.warnSoft, borderColor: G.warn },
  savePill: { paddingHorizontal: 10, minHeight: 32, justifyContent: 'center', borderRadius: 999, backgroundColor: G.okSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: G.ok },
  saveText: { color: G.ok, fontFamily: F.semibold, fontSize: 12 },
  mono: { fontFamily: F.num },
  iconBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 36, minHeight: 36, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 999, backgroundColor: G.glass1, borderWidth: StyleSheet.hairlineWidth, borderColor: G.border },
  iconBtnText: { color: G.text2, fontFamily: F.semibold, fontSize: 13 },
  stopGlyph: { width: 10, height: 10, borderRadius: 2, borderWidth: 1.6, borderColor: G.text2 },
  // glassModal made opaque: at 92% the page's text showed through the menu.
  menu: { position: 'absolute', right: 16, width: 248, padding: 6, borderRadius: 14, backgroundColor: 'rgb(18, 21, 29)', borderWidth: StyleSheet.hairlineWidth, borderColor: G.borderStrong, ...shadowsFor(true).shadow2 },
  menuHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10, marginBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: G.border },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, minHeight: 40, borderRadius: 10 },
  menuText: { color: G.text, fontFamily: F.semibold, fontSize: 14 },
  menuSub: { color: G.text3, fontFamily: F.regular, fontSize: 12 },
  menuLabel: { color: G.text3, fontFamily: F.semibold, fontSize: 12, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6, marginTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: G.border },
  langGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  langItem: { width: '48.5%', flexGrow: 1, minHeight: 40, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10 },
  status: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 6, backgroundColor: G.glassBar, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: G.border },
  statusText: { flex: 1, color: G.text3, fontFamily: F.regular, fontSize: 12 },
  statusLinkArea: { marginVertical: -6, marginRight: -16, paddingVertical: 6, paddingHorizontal: 16 }, // all of the low bar, for a finger
  statusLink: { color: G.text2, fontFamily: F.semibold, fontSize: 12 },
  modalScrim: { flex: 1, backgroundColor: 'rgba(4, 5, 9, 0.72)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  modal: { flexGrow: 0, maxHeight: '100%', width: '100%', maxWidth: 520, padding: 20, borderRadius: 20, backgroundColor: G.glassModal, borderWidth: StyleSheet.hairlineWidth, borderColor: G.borderStrong },
  modalTitle: { color: G.text, fontFamily: F.bold, fontSize: 18 },
  modalSub: { color: G.text2, fontFamily: F.regular, fontSize: 13, marginTop: 4, marginBottom: 12 },
  scRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: G.border },
  scLabel: { flex: 1, color: G.text2, fontFamily: F.regular, fontSize: 14 },
  scKey: { color: G.text, fontSize: 12 },
});
