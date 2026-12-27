/// <reference types="jest" />
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Processing from '../src/app/processing';

const mockTranscribe = jest.fn();
const mockApply = jest.fn();
const mockState = { sessionReady: true, jobs: [], projects: { p: { instrument: 'phin' } }, sections: { s: { id: 's', projectId: 'p', notes: [] } }, draft: { separation: 'off' } };
jest.mock('expo-router', () => ({ router: { replace: jest.fn() }, useLocalSearchParams: () => ({ sectionId: 's' }) }));
jest.mock('@/state/store', () => ({
  getState: () => mockState, setActiveJob: jest.fn(), clearActiveJob: jest.fn(),
  useStore: (selector: (s: unknown) => unknown) => selector(mockState),
  useSectionContext: () => {},
}));
jest.mock('@/lib/transcribe', () => ({
  transcribeSection: (...args: unknown[]) => mockTranscribe(...args),
  applyPhinLai: (...args: unknown[]) => mockApply(...args),
  isAbort: () => false, stepsFor: () => ['queued'], STEP_KEYS: { queued: 'processingQueued' },
}));
jest.mock('@/components/ui/motion', () => ({
  Bob: ({ children }: { children: React.ReactNode }) => children,
  ProgressBar: () => null, Pulse: () => null, ShimmerBar: () => null,
}));
jest.mock('@/components/ui/mascot', () => ({ Mascot: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));

beforeEach(() => {
  mockTranscribe.mockReset().mockResolvedValue({ noteCount: 1, flagged: 0, phinLai: { selected: 'yai', suggested: 'noi' } });
  mockApply.mockReset().mockResolvedValue({ noteCount: 1, flagged: 0 });
});

test('keeping selected lai dismisses suggestion without changing result', async () => {
  await render(<Processing />);
  await screen.findByText('ต้องการเปลี่ยนลายพิณไหม?');
  fireEvent.press(screen.getByRole('button', { name: 'ใช้ลายเดิม' }));
  await waitFor(() => expect(screen.queryByText('ต้องการเปลี่ยนลายพิณไหม?')).toBeNull());
  expect(mockApply).not.toHaveBeenCalled();
});

test('changing lai saves suggestion and dismisses popup after success', async () => {
  await render(<Processing />);
  await screen.findByText('ต้องการเปลี่ยนลายพิณไหม?');
  fireEvent.press(screen.getByRole('button', { name: 'เปลี่ยนเป็นลายเล็ก' }));
  await waitFor(() => expect(mockApply).toHaveBeenCalledWith('s', 'noi', expect.anything()));
  await waitFor(() => expect(screen.queryByText('ต้องการเปลี่ยนลายพิณไหม?')).toBeNull());
});

test('failed change offers retry and preserves choice', async () => {
  mockApply.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ noteCount: 1, flagged: 0 });
  await render(<Processing />);
  await screen.findByText('ต้องการเปลี่ยนลายพิณไหม?');
  fireEvent.press(screen.getByRole('button', { name: 'เปลี่ยนเป็นลายเล็ก' }));
  await screen.findByText('เปลี่ยนลายยังไม่สำเร็จ ลองกดอีกครั้งได้');
  fireEvent.press(screen.getByRole('button', { name: 'เปลี่ยนเป็นลายเล็ก' }));
  await waitFor(() => expect(screen.queryByText('ต้องการเปลี่ยนลายพิณไหม?')).toBeNull());
  expect(mockApply).toHaveBeenCalledTimes(2);
});
