import { LegalPage } from '@/components/account/legal';

export default function Terms() {
  return <LegalPage title="termsTitle" sections={['termsService', 'termsContent', 'termsOwn', 'termsRules', 'termsAsIs']} />;
}
