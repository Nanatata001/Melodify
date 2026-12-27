/// <reference types="jest" />
import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { shareUrl } from '@/components/share/confirm';
import { openSharedScore } from '@/components/share/copy-to-mine';
import { SettingsCard } from '@/components/source/settings-card';
import { MissingAudio } from '@/components/v13/studio/missing-audio';
import { SUPPORTED_LANGS, translate } from '@/lib/v13/i18n';
import en from '@/lib/v13/lang/en.json';
import ja from '@/lib/v13/lang/ja.json';
import nan from '@/lib/v13/lang/nan.json';
import th from '@/lib/v13/lang/th.json';
import yue from '@/lib/v13/lang/yue.json';
import zh from '@/lib/v13/lang/zh.json';
import { createStarterProject, getActiveV13Project, getV13State } from '@/state/v13-store';
import type { StudioClip, StudioProject } from '@/types/v13';

test('all six languages have the same wording keys', () => {
  const dicts = { th, en, zh, yue, nan, ja };
  expect(Object.keys(dicts).sort()).toEqual([...SUPPORTED_LANGS].sort());
  for (const dict of Object.values(dicts)) expect(Object.keys(dict).sort()).toEqual(Object.keys(th).sort());
});

test('a project opened on another device names the tracks whose audio stayed behind', async () => {
  const project = createStarterProject();
  const opened = (uri?: string): StudioProject => ({
    ...project,
    layers: [{ ...project.layers[0], name: 'พิณนำ', clips: [{ id: 'c', name: 'clip.wav', mediaId: 'm', uri, synthNotes: null } as StudioClip] }],
  });
  const view = await render(<MissingAudio project={opened()} />);
  expect(screen.getByText(translate('th', 'studioAudioElsewhere').replace('{names}', 'พิณนำ'))).toBeTruthy();
  await view.rerender(<MissingAudio project={opened('blob:here')} />);
  expect(view.toJSON()).toBeNull();
});

test('a server that cannot separate instruments says so before anything is sent', async () => {
  const view = await render(<SettingsCard canSeparate={false} />);
  expect(screen.getByText(translate('th', 'uploadNoSeparation'))).toBeTruthy();
  await view.rerender(<SettingsCard canSeparate />);
  expect(screen.queryByText(translate('th', 'uploadNoSeparation'))).toBeNull();
});

test('a share link opens on the site it was made on', () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  Object.defineProperty(window, 'location', { value: { origin: 'https://site.example' }, configurable: true });
  expect(shareUrl('abc')).toBe('https://site.example/s/abc');
  jest.restoreAllMocks();
});

test('a shared score opens as one playable copy, and a changed one as a new copy', async () => {
  const token = 'a'.repeat(43);
  const note = { id: 'n1', type: 'note' as const, midi: 60, dur: 1, startMs: 0, endMs: 500 };
  const score = { title: 'เต้ยโขง', bpm: 100, instrument: 'phin' as const, compositionItems: [note] } as Parameters<typeof openSharedScore>[1];
  const before = getV13State().projects.length;
  await openSharedScore(token, score);
  await openSharedScore(token, score);
  expect(getV13State().projects).toHaveLength(before + 1);
  expect(getActiveV13Project()).toMatchObject({ title: 'เต้ยโขง', bpm: 100, compositionItems: [{ midi: 60 }] });
  await openSharedScore(token, { ...score, bpm: 90 });
  expect(getV13State().projects).toHaveLength(before + 2);
  expect(getActiveV13Project()?.bpm).toBe(90);
});
