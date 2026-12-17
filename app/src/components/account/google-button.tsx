import { useI18n } from '@/lib/v13/i18n';
import { T } from '@/components/ui/text';

export function GoogleButton() {
  const { t } = useI18n();
  return <T v="small" muted>{t('accountSignInWithGoogleOn')}</T>;
}
