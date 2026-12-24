import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { createElement } from 'react';
import { Platform } from 'react-native';

import Publish from '@/app/(tabs)/publish';
import * as projectFiles from '@/components/v13/publish/project-files';
import { PUBLISH_COPY } from '@/components/v13/publish/strings';
import * as wav from '@/lib/v13/export-wav';
import { translate } from '@/lib/v13/i18n';
import { getActiveV13Project, resetV13Store } from '@/state/v13-store';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const t = (key: string, fallback?: string) => translate('th', key, fallback);

beforeEach(resetV13Store);
afterEach(() => jest.restoreAllMocks());

test('native Publish disables WAV with a reason and exports real MIDI', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const deliver = jest.spyOn(projectFiles, 'deliverTextFile').mockResolvedValue(true);
  await render(createElement(Publish));
  expect(screen.getByRole('radio', { name: /WAV/, disabled: true }).props.accessibilityLabel)
    .toContain(t('publishWavUnavailable', PUBLISH_COPY.wavUnavailable));
  await fireEvent.press(screen.getByRole('radio', { name: /MIDI/ }));
  await fireEvent.changeText(screen.getByLabelText(t('lblFileName')), 'demo.mid');
  await fireEvent.press(screen.getByRole('button', { name: new RegExp('^' + t('btnExportNow')) }));
  await waitFor(() => expect(deliver).toHaveBeenCalledWith('demo.mid', expect.any(Uint8Array), 'audio/midi', expect.any(String)));
});

test('web Publish passes the selected LUFS setting through to WAV export', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
  Object.defineProperty(globalThis, 'OfflineAudioContext', { value: jest.fn(), configurable: true });
  const bytes = new Uint8Array([1, 2, 3]);
  const exportWav = jest.spyOn(wav, 'exportProjectToWav').mockResolvedValue(bytes);
  const deliver = jest.spyOn(projectFiles, 'deliverTextFile').mockResolvedValue(true);
  try {
    await render(createElement(Publish));
    await fireEvent.press(screen.getByRole('radio', { name: t('pubFmtWav'), disabled: false }));
    await fireEvent.press(screen.getByRole('button', { name: new RegExp('^' + t('lblLoudness') + ',') }));
    await fireEvent.press(screen.getByRole('radio', { name: t('pubLoudStd') }));
    await fireEvent.press(screen.getByRole('button', { name: new RegExp('^' + t('btnExportNow')) }));
    await waitFor(() => expect(deliver).toHaveBeenCalledWith(expect.stringMatching(/\.wav$/), bytes, 'audio/wav', expect.any(String)));
    expect(exportWav).toHaveBeenCalledWith(getActiveV13Project(), expect.any(Object), 'minus14');
  } finally {
    if (original) Object.defineProperty(globalThis, 'OfflineAudioContext', original);
    else Reflect.deleteProperty(globalThis, 'OfflineAudioContext');
  }
});

test('Publish previews the real score for paper formats only and names the format on the button', async () => {
  await render(createElement(Publish));
  await fireEvent.press(screen.getByRole('radio', { name: /\.txt/ }));
  expect(screen.getByText(/Tuning/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: /MIDI/ }));
  expect(screen.queryByText(/Tuning/)).toBeNull();
  expect(screen.getByRole('button', { name: `${t('btnExportNow')} MIDI` })).toBeTruthy();
});

test('Publish imports MusicXML as a separate active project', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const previous = getActiveV13Project()?.id;
  jest.spyOn(DocumentPicker, 'getDocumentAsync').mockResolvedValue({
    canceled: false,
    assets: [{ name: 'New.musicxml', uri: 'file:///new.musicxml', lastModified: 0 }],
  });
  jest.spyOn(FileSystem, 'readAsStringAsync').mockResolvedValue(
    '<score-partwise><part><measure><note><pitch><step>A</step><octave>4</octave></pitch>'
    + '<duration>1</duration></note></measure></part></score-partwise>',
  );
  await render(createElement(Publish));
  expect(screen.getByRole('button', { name: t('btnImportDb') })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: t('publishImportMusicXml', PUBLISH_COPY.importMusicXml) }));
  await waitFor(() => expect(getActiveV13Project()).toMatchObject({ title: 'New', compositionItems: [{ type: 'note', midi: 69, dur: 1 }] }));
  expect(getActiveV13Project()?.id).not.toBe(previous);
});
