import { useI18n } from '@/lib/v13/i18n';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { LegalLinks } from '@/components/account/legal';
import { Icon } from '@/components/ui/icon';
import { Badge, Card } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { sendsWholeFile } from '@/lib/transcribe';
import { updateDraft, useStore } from '@/state/store';
import { S, TOUCH, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function Check({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: React.ReactNode }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable accessibilityRole="checkbox" aria-checked={checked} accessibilityState={{ checked }} onPress={onToggle} style={styles.check}>
      <View style={[styles.box, checked && { backgroundColor: C.primary, borderColor: C.primary }]}>
        {checked ? <Icon name="check" size={18} color={C.onPrimary} strokeWidth={2.6} /> : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/** Consent (required) and keep-audio (optional, off by default). */
export function ConsentCard() {
  const { t } = useI18n();
  const { C } = useTheme();
  const consent = useStore((s) => s.draft.consent);
  const storeAudio = useStore((s) => s.draft.storeAudio);
  const [who, setWho] = useState(false);

  return (
    <Card>
      <T v="h3" accessibilityRole="header">{t('audioUsage')}</T>
      <Check checked={consent} onToggle={() => updateDraft({ consent: !consent })}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, alignItems: 'center' }}>
          <T v="bodyBold">{sendsWholeFile ? t('audioWhole') : t('audioSelected')}</T>
          <Badge label={t('audioRequired')} tone="warn" />
        </View>
        <T v="small" muted>{sendsWholeFile
          ? t('audioMobile')
          : t('audioWeb')}</T>
      </Check>
      <Check checked={storeAudio} onToggle={() => updateDraft({ storeAudio: !storeAudio })}>
        <T v="bodyBold">{t('storeAudio180')}</T>
        <T v="small" muted>{t('audioRetention')}</T>
      </Check>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: who }}
        onPress={() => setWho((v) => !v)}
        style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T v="smallBold" color={C.primaryInk}>{t('audioPrivacy')}</T>
        <Icon name={who ? 'up' : 'down'} size={20} color={C.primaryInk} />
      </Pressable>
      {who ? (
        <>
          <T v="small" muted>{t('audioTest')}</T>
          <LegalLinks />
        </>
      ) : null}
    </Card>
  );
}

const makeStyles = (C: Colors) => ({
  check: { flexDirection: 'row' as const, gap: S.md, alignItems: 'flex-start' as const, minHeight: TOUCH },
  box: {
    width: 26, height: 26, marginTop: 2, borderRadius: 8, borderWidth: 2, borderColor: C.lineInput,
    backgroundColor: C.surface, alignItems: 'center' as const, justifyContent: 'center' as const,
  },
});
