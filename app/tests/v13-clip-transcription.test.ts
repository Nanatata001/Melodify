import { hasToken } from '@/lib/api';
import { pollTranscription, submitClipJob } from '@/lib/v13/backend-bridge';
import { jobLost } from '@/lib/v13/friendly-error';
import { applyClipTranscription, resumePendingTranscriptions } from '@/lib/v13/clip-transcription';
import { getPendingTranscriptions, setPendingTranscription, type PendingTranscription } from '@/lib/v13/storage';
import { createV13Project, getActiveV13Project, getV13State, resetV13Store, selectV13Project, updateActiveV13Project } from '@/state/v13-store';

jest.mock('@/lib/api', () => ({ hasToken: jest.fn(() => true) }));
jest.mock('@/lib/dialog-queue', () => ({ showAlert: jest.fn() }));
jest.mock('@/lib/v13/backend-bridge', () => ({
  ...jest.requireActual('@/lib/v13/backend-bridge'),
  pollTranscription: jest.fn(),
  submitClipJob: jest.fn(),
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

describe('a finished transcription never costs the user their work', () => {
  const result = { jobId: 9, bpm: 80, items: [{ id: 'new' }] as never, separatedAudioUrl: null, sourceAudioUrl: null };
  const jobFor = (projectId: string): PendingTranscription => ({
    queueId: 'q3', projectId, instrument: 'guitar', tuning: '', consentStoreAudio: false, clipUri: '', clipDuration: 5, scoreRevision: 0,
  });

  test('an edit made before the job started still keeps the score; the result opens as a new project', async () => {
    resetV13Store();
    const before = getActiveV13Project()!;
    updateActiveV13Project((p) => ({ ...p, title: 'mine', compositionItems: [...p.compositionItems] }));
    const edited = getActiveV13Project()!;
    const job = { ...jobFor(before.id), scoreRevision: edited.scoreRevision };
    await applyClipTranscription(job, result, undefined);
    expect(getV13State().projects.find((p) => p.id === before.id)).toMatchObject({ title: 'mine', compositionItems: edited.compositionItems });
    expect(getActiveV13Project()!.id).not.toBe(before.id);
  });

  test('a job whose project is not open stays queued', async () => {
    resetV13Store();
    const id = getActiveV13Project()!.id;
    jest.mocked(setPendingTranscription).mockClear();
    jest.mocked(getPendingTranscriptions).mockReturnValue([jobFor(id)]);
    jest.mocked(pollTranscription).mockResolvedValueOnce(result);
    selectV13Project(createV13Project({ title: 'B' }).id);
    expect(getActiveV13Project()!.id).not.toBe(id);
    resumePendingTranscriptions();
    await flush();
    expect(setPendingTranscription).not.toHaveBeenCalled();
  });
});

test('a resumed job the server forgot is sent again once and its record moves to the new id', async () => {
  resetV13Store();
  const job: PendingTranscription = {
    queueId: 'old', projectId: getActiveV13Project()!.id, instrument: 'phin', tuning: '', consentStoreAudio: false,
    clipUri: 'file:///clip.wav', clipDuration: 5,
  };
  jest.mocked(setPendingTranscription).mockClear();
  jest.mocked(getPendingTranscriptions).mockReturnValue([job]);
  jest.mocked(pollTranscription).mockRejectedValueOnce(jobLost('(404)'));
  jest.mocked(submitClipJob).mockImplementationOnce(async (_req, _progress, _signal, onQueued) => {
    onQueued?.(async () => {}, 'new');
    throw jobLost('(404)');
  });
  resumePendingTranscriptions();
  await flush();
  expect(submitClipJob).toHaveBeenCalledTimes(1);
  expect(setPendingTranscription).toHaveBeenCalledWith('new', { ...job, queueId: 'new', resubmitted: true });
  expect(jest.mocked(setPendingTranscription).mock.lastCall).toEqual(['new', null]);
});
