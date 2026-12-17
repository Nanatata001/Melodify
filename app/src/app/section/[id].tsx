import { useLocalSearchParams } from 'expo-router';

import { LegacyScoreRedirect } from '@/components/legacy-score-redirect';

export default function SectionRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LegacyScoreRedirect sectionId={id} />;
}
