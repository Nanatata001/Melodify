import { useLocalSearchParams } from 'expo-router';

import { LegacyScoreRedirect } from '@/components/legacy-score-redirect';

export default function ProjectRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LegacyScoreRedirect projectId={id} />;
}
