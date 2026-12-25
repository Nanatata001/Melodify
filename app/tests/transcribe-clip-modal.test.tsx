/// <reference types="jest" />
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { TranscribeClipModal } from '@/components/v13/studio/transcribe-clip-modal';
import { transcribeClipOnBackend } from '@/lib/v13/backend-bridge';
import { translate } from '@/lib/v13/i18n';
import { getPendingTranscriptions, setPendingTranscription } from '@/lib/v13/storage';
import type { StudioClip } from '@/types/v13';

jest.mock('@/lib/v13/backend-bridge', () => ({ transcribeClipOnBackend: jest.fn() }));
jest.mock('@/lib/v13/storage', () => ({
  getPendingTranscriptions: jest.fn(() => []),
  setPendingTranscription: jest.fn().mockResolvedValue(undefined),
}));

const clip = { id: 'c1', name: 'clip.wav', uri: 'file:///clip.wav', duration: 12 } as StudioClip;
const resumeNote = translate('th', 'transcribeResumesLater');

beforeEach(() => {
  jest.mocked(setPendingTranscription).mockClear();
  jest.mocked(transcribeClipOnBackend).mockReset();
});

test.each([
  ['keeps', new TypeError('Network request failed'), true],
  ['forgets', new Error('ถอดโน้ตไม่สำเร็จ'), false],
])('%s the queued job when the transcription fails', async (_label, error, kept) => {
  jest.mocked(getPendingTranscriptions).mockReturnValue([{ queueId: 'old', projectId: 'other' } as never]);
  jest.mocked(transcribeClipOnBackend).mockImplementation(async (_req, _onProgress, _signal, onQueued) => {
    onQueued?.(async () => undefined, 'q1');
    throw error;
  });
  await render(<TranscribeClipModal visible clip={clip} onClose={jest.fn()} />);
  await act(async () => fireEvent.press(screen.getByText(translate('th', 'btnConfirm'))));
  expect(transcribeClipOnBackend).not.toHaveBeenCalled(); // nothing is sent before the user agrees
  await act(async () => fireEvent.press(screen.getByText(translate('th', 'consentAudioLbl'))));
  await act(async () => fireEvent.press(screen.getByText(translate('th', 'btnConfirm'))));
  expect(screen.getByText(kept ? translate('th', 'errNetwork') : 'ถอดโน้ตไม่สำเร็จ')).toBeTruthy();
  const calls = jest.mocked(setPendingTranscription).mock.calls;
  expect(calls).toContainEqual(['q1', expect.objectContaining({ queueId: 'q1', clipUri: 'file:///clip.wav' })]);
  expect(calls.some(([id, job]) => id === 'q1' && job === null)).toBe(!kept);
  // Another project's waiting job is left alone.
  expect(calls.some(([id]) => id === 'old')).toBe(false);
  expect(screen.queryByText(resumeNote) !== null).toBe(kept);
});
