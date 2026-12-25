import { LegalPage } from '@/components/account/legal';

export default function Privacy() {
  return (
    <LegalPage title="accountPrivacyPolicy"
      sections={['privacyData', 'privacyPlace', 'privacyAudio', 'privacyShare', 'privacyWho', 'privacyRights', 'privacyAge']} />
  );
}
