import { router } from 'expo-router';
import { ScrollView } from 'react-native';

import { ReportProblem } from '@/components/account/legal';
import { Button } from '@/components/ui/button';
import { T } from '@/components/ui/text';
import { GlassCard } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { S } from '@/theme/tokens';
import { V13_DARK } from '@/theme/v13-tokens';

export default function NotFound() {
  const { t } = useI18n();
  return (
    <ScrollView style={{ backgroundColor: V13_DARK.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: S.lg }}>
      <GlassCard elevated style={{ width: '100%', maxWidth: 420, gap: S.md, backgroundColor: V13_DARK.glassModal }}>
        <T v="h2" accessibilityRole="header">{t('notFoundTitle')}</T>
        <T v="small" muted>{t('notFoundBody')}</T>
        <Button label={t('processingBackToHome')} icon="home" onPress={() => router.replace('/')} />
        <ReportProblem />
      </GlassCard>
    </ScrollView>
  );
}
