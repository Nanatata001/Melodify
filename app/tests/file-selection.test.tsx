/// <reference types="jest" />
import { fireEvent, render, screen } from '@testing-library/react-native';
import NewTranscription from '../src/app/new';

const mockPick = jest.fn();
const mockUpdate = jest.fn();
const mockDuration = jest.fn();
jest.mock('expo-document-picker', () => ({ getDocumentAsync: (...args: unknown[]) => mockPick(...args) }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() }, useLocalSearchParams: () => ({}) }));
jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => true }));
jest.mock('@/state/store', () => ({
  useStore: (selector: (s: unknown) => unknown) => selector({ sessionReady: true, projects: {}, draft: {
    source: 'file', audio: null, sel: [0, 0], consent: false, instrument: 'phin',
  } }),
  resetDraft: jest.fn(), updateDraft: (...args: unknown[]) => mockUpdate(...args),
  getState: () => ({ projects: {}, draft: { projectId: null } }),
}));
jest.mock('@/components/source/source-utils', () => ({
  MAX_FILE_BYTES: 100, MAX_SEL: 600, defaultSel: (d: number) => [0, d], estimateSec: (s: number) => s, clampSel: (sel: unknown) => sel, isVideoFile: () => false,
  goHint: () => '', stripExt: (s: string) => s, readDuration: (...args: unknown[]) => mockDuration(...args),
}));
jest.mock('@/components/source/consent-card', () => ({ ConsentCard: () => null }));
jest.mock('@/components/source/settings-card', () => ({ SettingsCard: () => null }));
jest.mock('@/components/source/range-picker', () => ({ RangePicker: () => null }));
jest.mock('@/components/source/record-panel', () => ({ RecordPanel: () => null }));
jest.mock('@/lib/transcribe', () => ({ sendsWholeFile: false }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));

beforeEach(() => { mockPick.mockReset(); mockUpdate.mockReset(); mockDuration.mockReset(); });

test('cancelling file picker does not create an audio selection', async () => {
  mockPick.mockResolvedValue({ canceled: true, assets: null });
  await render(<NewTranscription />);
  fireEvent.press(screen.getByRole('button', { name: 'เลือกไฟล์เสียงหรือวิดีโอ' }));
  expect(await screen.findByText('ยังขาด: เลือกเสียง · ยินยอมส่งเสียง')).toBeTruthy();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('unreadable file shows a recovery message and keeps selection empty', async () => {
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file://bad.wav', name: 'bad.wav', size: 20 }] });
  mockDuration.mockRejectedValue(new Error('cannot decode'));
  await render(<NewTranscription />);
  fireEvent.press(screen.getByRole('button', { name: 'เลือกไฟล์เสียงหรือวิดีโอ' }));
  expect(await screen.findByText('อ่านไฟล์นี้ไม่ได้')).toBeTruthy();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('oversized file is rejected before reading or selecting it', async () => {
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file://large.wav', name: 'large.wav', size: 101 }] });
  await render(<NewTranscription />);
  fireEvent.press(screen.getByRole('button', { name: 'เลือกไฟล์เสียงหรือวิดีโอ' }));
  expect(await screen.findByText('ไฟล์ใหญ่เกินไป')).toBeTruthy();
  expect(mockDuration).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
});
