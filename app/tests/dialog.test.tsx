/// <reference types="jest" />
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { DialogHost, inferDialogTone, isDialogOpen, showAlert, showConfirm } from '@/components/ui/dialog';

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

test('a fast second press does not confirm the next queued dialog (double-click guard)', async () => {
  const first = jest.fn();
  const second = jest.fn();

  await render(<DialogHost />);

  await act(() => {
    showConfirm({ title: 'ยืนยันครั้งแรก', confirmLabel: 'ตกลงหนึ่ง', onConfirm: first });
    showConfirm({ title: 'ยืนยันครั้งที่สอง', confirmLabel: 'ตกลงสอง', onConfirm: second });
  });

  await screen.findByText('ยืนยันครั้งแรก');
  await fireEvent.press(screen.getByRole('button', { name: 'ตกลงหนึ่ง' }));
  await screen.findByText('ยืนยันครั้งที่สอง');
  await fireEvent.press(screen.getByRole('button', { name: 'ตกลงสอง' }));

  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  expect(isDialogOpen()).toBe(true);

  // Clean up the queue for other tests once the guard window has passed.
  const realNow = Date.now;
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + 1000);
  await fireEvent.press(screen.getByRole('button', { name: 'ตกลงสอง' }));
  expect(second).toHaveBeenCalledTimes(1);
  expect(isDialogOpen()).toBe(false);
  jest.restoreAllMocks();
});
