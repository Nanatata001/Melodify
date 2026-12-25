/// <reference types="jest" />
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ConsentCard } from '../src/components/source/consent-card';

const mockUpdateDraft = jest.fn();
let mockConsent = false;
let mockStoreAudio = false;
jest.mock('@/state/store', () => ({
  updateDraft: (...args: unknown[]) => mockUpdateDraft(...args),
  useStore: (selector: (state: unknown) => unknown) => selector({ draft: { consent: mockConsent, storeAudio: mockStoreAudio } }),
}));
jest.mock('@/lib/transcribe', () => ({ sendsWholeFile: false }));
jest.mock('expo-router', () => ({ Link: 'Link', router: {} }));

beforeEach(() => { mockConsent = false; mockStoreAudio = false; mockUpdateDraft.mockClear(); });

test('processing consent and audio retention start unchecked and can be selected independently', async () => {
  await render(<ConsentCard />);
  const choices = screen.getAllByRole('checkbox');
  expect(choices).toHaveLength(2);
  expect(choices[0].props.accessibilityState.checked).toBe(false);
  expect(choices[1].props.accessibilityState.checked).toBe(false);
  fireEvent.press(choices[0]);
  expect(mockUpdateDraft).toHaveBeenCalledWith({ consent: true });
  fireEvent.press(choices[1]);
  expect(mockUpdateDraft).toHaveBeenCalledWith({ storeAudio: true });
});
