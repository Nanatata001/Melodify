import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Platform } from 'react-native';

import Home from '@/app/(tabs)/index';
import Publish from '@/app/(tabs)/publish';
import { HomeTour } from '@/components/v13/home/home-tour';
import * as projectFiles from '@/components/v13/publish/project-files';
import { translate } from '@/lib/v13/i18n';
import { createV13Share, listV13Shares } from '@/lib/v13/backend-bridge';
import { createV13Project, getActiveV13Project, getV13State, patchV13Prefs, resetV13Store } from '@/state/v13-store';
import { setState } from '@/state/store';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/v13/audio-engine', () => ({ v13AudioEngine: { stop: jest.fn() } }));
jest.mock('@/lib/v13/backend-bridge', () => ({
  ...jest.requireActual('@/lib/v13/backend-bridge'),
  createV13Share: jest.fn(),
  listV13Shares: jest.fn(),
  revokeV13Share: jest.fn(),
}));

const t = (key: string, fallback?: string) => translate('th', key, fallback);

beforeEach(() => {
  jest.clearAllMocks();
  setState({ user: null });
  jest.mocked(listV13Shares).mockResolvedValue([]);
  resetV13Store();
});

afterEach(() => jest.restoreAllMocks());

test('Home creates a blank guitar project and confirms deletion from recent projects', async () => {
  await render(<Home />);
  await fireEvent.press(screen.getByRole('button', { name: t('guitarBlank') }));

  const project = getActiveV13Project();
  expect(project).toMatchObject({ instrument: 'guitar', strings: 6, compositionItems: [] });
  expect(router.push).toHaveBeenCalledWith('/score');

  await fireEvent.press(screen.getByRole('button', { name: `${t('btnDelete')} ${project?.title}` }));
  expect(getActiveV13Project()?.id).toBe(project?.id);
  await fireEvent.press(screen.getByRole('button', { name: t('btnDelete') }));
  expect(getV13State().projects.find(({ id }) => id === project?.id)).toBeUndefined();

  await fireEvent.press(screen.getByRole('button', { name: t('homeUndoDelete', 'เลิกทำ') }));
  expect(getV13State().projects.find(({ id }) => id === project?.id)).toBeDefined();
});

test('Home tour steps through, closes for good, and reopens from settings', async () => {
  await render(<HomeTour />);
  for (let i = 0; i < 4; i++) await fireEvent.press(screen.getByRole('button', { name: t('tourNext') }));
  await fireEvent.press(screen.getByRole('button', { name: t('homeCoachGotIt') }));
  expect(getV13State().prefs.coachDismissed).toBe(true);
  expect(screen.queryByText(t('step1'))).toBeNull();

  await act(() => patchV13Prefs({ coachDismissed: false }));
  expect(await screen.findByText(t('step1'))).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: t('btnClose') }));
  expect(getV13State().prefs.coachDismissed).toBe(true);
});

test('Home opens the demo in Score on native too', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await render(<Home />);
  await fireEvent.press(screen.getByRole('button', { name: t('btnTryDemo') }));

  expect(router.push).toHaveBeenCalledWith('/score');
});

test('Home opens the starter melody in Score and reuses the demo project on web', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  await render(<Home />);
  const button = screen.getByRole('button', { name: t('btnTryDemo') });
  await fireEvent.press(button);
  const demo = getActiveV13Project();
  const projectCount = getV13State().projects.length;
  expect(demo?.compositionItems.length).toBeGreaterThan(0);
  expect(demo?.instrument).toBe('phin');
  expect(getV13State().transport).toMatchObject({ audioSource: 'synth', currentTimeSec: 0, playing: true });
  expect(router.push).toHaveBeenCalledWith('/score');

  await fireEvent.press(button);
  expect(getActiveV13Project()?.id).toBe(demo?.id);
  expect(getV13State().projects).toHaveLength(projectCount);
});

test('Publish exports MusicXML under the chosen filename and exposes the three real A4 layouts', async () => {
  const deliver = jest.spyOn(projectFiles, 'deliverTextFile').mockResolvedValue(true);
  await render(<Publish />);

  const choices = screen.getAllByRole('radio').map((choice) => String(choice.props.accessibilityLabel));
  expect(choices.filter((label) => label.includes('A4'))).toHaveLength(3);
  expect(choices.join(' ')).toMatch(/WAV/);
  expect(choices.join(' ')).toMatch(/MIDI/);
  await fireEvent.press(screen.getByRole('radio', { name: /MusicXML/ }));
  await fireEvent.changeText(screen.getByLabelText(t('lblFileName')), 'ตัวอย่าง โน้ต.musicxml');
  await fireEvent.press(screen.getByRole('button', { name: new RegExp('^' + t('btnExportNow')) }));

  await waitFor(() => expect(deliver).toHaveBeenCalledWith(
    'ตัวอย่าง_โน้ต.musicxml',
    expect.stringContaining('<score-partwise'),
    'application/vnd.recordare.musicxml+xml',
    expect.any(String),
  ));
});

test('Publish counts notes and chords while excluding rests', async () => {
  createV13Project({
    compositionItems: [
      { id: 'note', type: 'note', dur: 1, midi: 64 },
      { id: 'chord', type: 'chord', dur: 1, chord: 'C' },
      { id: 'rest', type: 'rest', dur: 1 },
    ],
    bpm: 92,
  });
  await render(<Publish />);
  expect(screen.getByText('2')).toBeTruthy();
  expect(screen.getByText('92 BPM')).toBeTruthy();
});

test('Publish share card asks guests to sign in without showing share controls', async () => {
  await render(<Publish />);
  expect(screen.getByText(t('sharingSignInWithGoogleAnd'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('createShare') })).toBeNull();
});

test('Publish creates a share link with the chosen expiry and lists it', async () => {
  setState({ user: { name: 'Test', email: 'test@example.com' } });
  const mockCreate = jest.mocked(createV13Share).mockResolvedValue({
    id: 'sh1',
    token: 'test-score-token',
    expires_at: null,
  });
  await render(<Publish />);
  await fireEvent.press(screen.getByRole('radio', { name: t('publishShareNeverExpires', 'ไม่หมดอายุ') }));
  await fireEvent.press(screen.getByRole('button', { name: t('createShare') }));

  expect(mockCreate).toHaveBeenCalledWith(getActiveV13Project()?.id, null);
  expect(await screen.findByText(/\/s\/test-score-token$/)).toBeTruthy();
  expect(screen.getByRole('button', { name: t('sharingCopyLink') })).toBeTruthy();
  expect(screen.getByRole('button', { name: t('sharingRevokeLink') })).toBeTruthy();
  expect(screen.getByRole('button', { name: t('share') })).toBeTruthy();
});
