import { hasToken } from '@/lib/api';
import { pollTranscription } from '@/lib/v13/backend-bridge';
import { resumePendingTranscriptions } from '@/lib/v13/clip-transcription';
import { getPendingTranscriptions, setPendingTranscription, type PendingTranscription } from '@/lib/v13/storage';
import { getActiveV13Project, resetV13Store } from '@/state/v13-store';

jest.mock('@/lib/api', () => ({ hasToken: jest.fn(() => true) }));
jest.mock('@/lib/dialog-queue', () => ({ showAlert: jest.fn() }));
jest.mock('@/lib/v13/backend-bridge', () => ({
  ...jest.requireActual('@/lib/v13/backend-bridge'),
  pollTranscription: jest.fn(),
}));
jest.mock('@/lib/v13/storage', () => ({
  getPendingTranscriptions: jest.fn(),
  setPendingTranscription: jest.fn().mockResolvedValue(undefined),
  keepRemoteMedia: jest.fn((url: string) => Promise.resolve(url)),
}));

const flush = () => new Promise((r) => setTimeout(r, 0));

test('a job queued before a reload is finished into its project, and kept while signed out', async () => {
  resetV13Store();
  const projectId = getActiveV13Project()!.id;
  const job: PendingTranscription = {
    queueId: 'q1', projectId, instrument: 'guitar', tuning: '', consentStoreAudio: false,
    clipUri: 'file:///clip.wav', clipDuration: 12,
  };
  jest.mocked(getPendingTranscriptions).mockReturnValue([job]);

  jest.mocked(pollTranscription).mockRejectedValueOnce(new Error('ตรวจสถานะคิวไม่สำเร็จ (401)'));
  resumePendingTranscriptions();
  await flush();
  expect(setPendingTranscription).not.toHaveBeenCalled();

  jest.mocked(hasToken).mockReturnValueOnce(false);
  resumePendingTranscriptions();
  expect(pollTranscription).toHaveBeenCalledTimes(1);

  const items = [{ id: 'n1' }] as never;
  jest.mocked(pollTranscription).mockResolvedValueOnce({ jobId: 7, bpm: 90, items, separatedAudioUrl: null, sourceAudioUrl: null });
  resumePendingTranscriptions();
  await flush();
  const project = getActiveV13Project()!;
  expect(project).toMatchObject({ lastJobId: 7, bpm: 90, instrument: 'guitar', strings: 6, sourceAudioUri: 'file:///clip.wav', compositionItems: items });
  expect(setPendingTranscription).toHaveBeenCalledWith('q1', null);
});

test('a job for a project that is not on screen (another account set aside) waits for it', () => {
  jest.mocked(getPendingTranscriptions).mockReturnValue([{
    queueId: 'q2', projectId: 'not-on-screen', instrument: 'phin', tuning: '', consentStoreAudio: false, clipUri: '', clipDuration: 5,
  }]);
  jest.mocked(pollTranscription).mockClear();
  resumePendingTranscriptions();
  expect(pollTranscription).not.toHaveBeenCalled();
});
