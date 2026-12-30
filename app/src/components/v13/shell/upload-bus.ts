import { router } from 'expo-router';
import { Platform } from 'react-native';

let opener: Element | null = null;
/** Web: what had the focus when the upload panel was asked for. */
export const uploadOpener = () => opener;

/** The topbar "อัปโหลด / ลิงก์" action: the existing new-project flow (file, mic, YouTube link). */
export function openV13Upload(): void {
  // Now, for the page behind goes inert and loses its focus before the panel has loaded.
  if (Platform.OS === 'web') opener = document.activeElement;
  router.push('/new');
}
