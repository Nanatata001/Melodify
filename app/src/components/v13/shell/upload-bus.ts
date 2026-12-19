import { router } from 'expo-router';

/** The topbar "อัปโหลด / ลิงก์" action: the existing new-project flow (file, mic, YouTube link). */
export function openV13Upload(): void {
  router.push('/new');
}
