import { Notice } from '@/components/ui/primitives';
import { useI18n } from '@/lib/v13/i18n';
import type { StudioProject } from '@/types/v13';

/** Audio stays on the device it was imported on, so a synced project opened elsewhere has its notes but not its sound. */
export function MissingAudio({ project }: { project: StudioProject }) {
  const { t } = useI18n();
  const silent = project.layers.filter(({ clips }) => clips.some(({ mediaId, uri, synthNotes }) => mediaId && !uri && !synthNotes));
  if (!silent.length) return null;
  return <Notice>{t('studioAudioElsewhere', { names: silent.map(({ name }) => name).join(', ') })}</Notice>;
}
