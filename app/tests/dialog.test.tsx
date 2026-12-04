/// <reference types="jest" />
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { DialogHost, inferDialogTone, showAlert, showConfirm } from '@/components/ui/dialog';

test('inferDialogTone maps Thai titles to semantic tones', () => {
  expect(inferDialogTone('ลบโปรเจกต์')).toBe('danger');
  expect(inferDialogTone('ล้างร่างนี้?')).toBe('warn');
  expect(inferDialogTone('บันทึกสำเร็จ')).toBe('ok');
  expect(inferDialogTone('แจ้งข้อมูล')).toBe('info');
});

test('DialogHost renders confirm dialog, fires onConfirm, and dismisses cleanly on cancel', async () => {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();

  await render(<DialogHost />);

  await act(() => {
    showConfirm({
      title: 'ลบโปรเจกต์',
      message: 'ข้อมูลทั้งหมดจะถูกลบถาวร',
      confirmLabel: 'ลบเลย',
      onConfirm,
    });
  });

  await screen.findByText('ลบโปรเจกต์');
  expect(screen.getByText('ข้อมูลทั้งหมดจะถูกลบถาวร')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'ลบเลย' }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText('ลบโปรเจกต์')).toBeNull());

  await act(() => {
    showConfirm({
      title: 'ล้างร่างนี้?',
      message: 'ร่างปัจจุบันจะถูกรีเซ็ต',
      confirmLabel: 'ล้างร่าง',
      onConfirm,
      onCancel,
    });
  });

  await screen.findByText('ล้างร่างนี้?');

  await fireEvent.press(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText('ล้างร่างนี้?')).toBeNull());
});

test('DialogHost renders alert dialog and dismisses when ตกลง is pressed', async () => {
  const onClose = jest.fn();

  await render(<DialogHost />);

  await act(() => {
    showAlert({
      title: 'บันทึกสำเร็จ',
      message: 'บันทึกการเปลี่ยนแปลงเรียบร้อยแล้ว',
      onClose,
    });
  });

  await screen.findByText('บันทึกสำเร็จ');
  expect(screen.getByText('บันทึกการเปลี่ยนแปลงเรียบร้อยแล้ว')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'ตกลง' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText('บันทึกสำเร็จ')).toBeNull());
});
