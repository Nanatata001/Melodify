import { useState } from 'react';

import { confirmAction } from '@/components/project/common';
import { Button } from '@/components/ui/button';
import { Notice, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { backupCurrentProject, CLOUD_BACKUP_ENABLED, overwriteCurrentProject, restoreCloudProjects } from '@/lib/cloud-backup';
import { useStore } from '@/state/store';
import { S } from '@/theme/tokens';

const detail = 'สำรองโน้ตและการตั้งค่าฝึก ไม่รวมไฟล์เสียงหรือลิงก์เผยแพร่';
function failureMessage(status: string, action: string): string {
  if (status === 'account_changed') return 'บัญชีเปลี่ยนไป กรุณาลองใหม่';
  if (status === 'quota') return 'พื้นที่สำรองเต็ม งานในเครื่องยังอยู่ครบ';
  if (status === 'too_large') return 'โปรเจกต์มีขนาดเกินที่สำรองได้ งานในเครื่องยังอยู่ครบ';
  if (status === 'rate_limited') return 'มีคำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่';
  if (status === 'unavailable') return 'เซิร์ฟเวอร์ยังไม่พร้อม กรุณาลองใหม่ งานในเครื่องยังอยู่ครบ';
  return `${action}ไม่สำเร็จ งานในเครื่องยังอยู่ครบ`;
}

function backupMessage(status: string): string {
  if (status === 'saved') return 'สำรองโน้ตแล้ว';
  if (status === 'saved_older') return 'สำรองเฉพาะข้อมูลก่อนแก้ไขล่าสุดแล้ว กรุณาสำรองอีกครั้งเพื่อเก็บการแก้ไขใหม่';
  if (status === 'conflict') return 'ข้อมูลบนคลาวด์ต่างจากในเครื่องนี้ งานในเครื่องยังอยู่ครบ หากต้องการใช้งานในเครื่องนี้ กดเขียนทับด้านล่าง';
  return failureMessage(status, 'สำรอง');
}

export function BackupProjectControl({ id }: { id: string }) {
  const user = useStore((s) => s.user);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  if (!CLOUD_BACKUP_ENABLED || !user) return null;
  const run = async (action: (id: string) => Promise<{ status: string }>) => {
    setBusy(true); setMessage('');
    try {
      const result = await action(id);
      setConflict(result.status === 'conflict');
      setMessage(backupMessage(result.status));
    } catch { setConflict(false); setMessage('สำรองไม่สำเร็จ ตรวจสอบการเข้าสู่ระบบและลองใหม่'); }
    finally { setBusy(false); }
  };
  return <Stack gap={S.sm}>
    <T v="small" muted>{detail}</T>
    <Button label="สำรองโน้ตขึ้นคลาวด์" kind="soft" busy={busy} disabled={busy} onPress={() => run(backupCurrentProject)} />
    {message ? <Notice>{message}</Notice> : null}
    {conflict ? <Button label="เขียนทับข้อมูลบนคลาวด์ด้วยงานในเครื่องนี้" kind="danger" disabled={busy}
      onPress={() => confirmAction('เขียนทับข้อมูลบนคลาวด์?',
        'ข้อมูลสำรองของโปรเจกต์นี้บนคลาวด์จะถูกแทนที่ด้วยงานในเครื่องนี้ และกู้คืนไม่ได้ งานในเครื่องจะไม่เปลี่ยนแปลง',
        'เขียนทับ', () => { void run(overwriteCurrentProject); })} /> : null}
  </Stack>;
}

export function RestoreProjectsControl() {
  const user = useStore((s) => s.user);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!CLOUD_BACKUP_ENABLED || !user) return null;
  return <Stack gap={S.sm}>
    <T v="small" muted>{detail} โปรเจกต์ที่มีข้อมูลต่างกันจะไม่ถูกเขียนทับ และโปรเจกต์ที่ลบจากเครื่องนี้จะกลับมาหากยังอยู่ในข้อมูลสำรอง</T>
    <Button label="กู้โปรเจกต์จากคลาวด์" kind="soft" busy={busy} disabled={busy} onPress={async () => {
      setBusy(true); setMessage('');
      try {
        const result = await restoreCloudProjects();
        setMessage(result.status === 'restored'
          ? `กู้ ${result.imported} โปรเจกต์ · ตรงกัน ${result.unchanged} · ข้อมูลต่างกัน ${result.conflicts}${result.revisionSaveFailed ? ' · บันทึกสถานะสำรองไม่สำเร็จ' : ''}`
          : failureMessage(result.status, 'กู้'));
      } catch { setMessage('กู้ไม่สำเร็จ ตรวจสอบการเข้าสู่ระบบและลองใหม่'); }
      finally { setBusy(false); }
    }} />
    {message ? <Notice>{message}</Notice> : null}
  </Stack>;
}
