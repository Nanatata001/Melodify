/// <reference types="jest" />
import { queueProgress } from '../src/lib/transcribe';
import { setLang } from '../src/lib/v13/i18n';
import { createStarterProject } from '../src/state/v13-store';
import { Platform } from 'react-native';
import { fetchMediaLink, hasToken, setApiBase, setToken, transcribe, type QueueStatus } from '../src/lib/api';

const input = {
  uri: 'file://clip.wav', name: 'clip.wav', mime: 'audio/wav', start: 4, end: 10,
  instrument: 'phin', lai: 'yai', tuning: 'yai', separation: 'none', storeAudio: false,
};
const status = (status: QueueStatus['status']) => ({ status, step: 'transcribe', step_th: 'ถอด', position: null, eta_s: null });
const response = (body: unknown, code = 200) => ({ ok: code < 400, status: code, json: async () => body });

beforeEach(() => {
  jest.useFakeTimers();
  setApiBase('http://localhost:8090');
  setToken('test-token');
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); setToken(null); });

test('reports queued and running progress before returning result without resubmitting', async () => {
  const result = { job_id: 1, sha: 'hash', cached: false, result: { events: [] } };
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response({ ...status('queued'), queue_id: 'queue/1' }) as Response)
    .mockResolvedValueOnce(response(status('running')) as Response)
    .mockResolvedValueOnce(response({ ...status('done'), result }) as Response);
  const progress: string[] = [];
  const promise = transcribe(input, (s) => progress.push(s.status));
  await jest.runAllTimersAsync();
  await expect(promise).resolves.toEqual(result);
  expect(progress).toEqual(['queued', 'running', 'done']);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[1][0]).toContain('queue%2F1');
  expect(fetchMock.mock.calls[0][1]?.method).toBe('POST');
});

test('retries use one submission ID and a new submission gets another', async () => {
  setApiBase('https://api.example.com');
  const result = { job_id: 1, sha: 'hash', cached: false, result: { events: [] } };
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValue(response({ ...status('done'), queue_id: 'q', result }) as Response);
  const first = transcribe(input, () => {});
  await jest.runAllTimersAsync();
  await first;
  await transcribe(input, () => {});
  const ids = fetchMock.mock.calls.map(([, init]) => (init?.body as FormData).get('submission_id'));
  expect(ids[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});

test('returns a server validation error and a later retry submits a new request', async () => {
  const result = { job_id: 2, sha: 'hash', cached: false, result: { events: [] } };
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response({ detail: 'ไฟล์ใหญ่เกินไป' }, 413) as Response)
    .mockResolvedValueOnce(response({ ...status('done'), queue_id: 'new', result }) as Response);
  await expect(transcribe(input, () => {})).rejects.toThrow('ไฟล์ใหญ่เกินไป');
  await expect(transcribe(input, () => {})).resolves.toEqual(result);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('abort while queued stops polling', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response({ ...status('queued'), queue_id: 'q' }) as Response);
  const controller = new AbortController();
  const promise = transcribe(input, () => controller.abort(), controller.signal);
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('an expired session stops the request and clears the credential', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response({}, 401) as Response);
  await expect(transcribe(input, () => {})).rejects.toThrow('กรุณาเข้าสู่ระบบใหม่');
  expect(hasToken()).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('switching accounts while queued never polls the old job with the new credential', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response({ ...status('queued'), queue_id: 'q' }) as Response);
  const result = expect(transcribe(input, () => setToken('another-account'))).rejects.toThrow('บัญชีหรือเซิร์ฟเวอร์เปลี่ยน');
  await jest.runAllTimersAsync();
  await result;
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('rejects an invalid submit response instead of polling an undefined queue', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValue(response({ ...status('queued') }) as Response);
  await expect(transcribe(input, () => {})).rejects.toThrow('ข้อมูลสถานะงานไม่ถูกต้อง');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('rejects an invalid polled status instead of polling indefinitely', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response({ ...status('queued'), queue_id: 'q' }) as Response)
    .mockResolvedValueOnce(response({ ...status('running'), status: 'mystery' }) as Response);
  const result = expect(transcribe(input, () => {})).rejects.toThrow('ข้อมูลสถานะงานไม่ถูกต้อง');
  await jest.runAllTimersAsync();
  await result;
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('media polling stops when the upload dialog closes', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response({ job_id: 'q' }) as Response);
  const controller = new AbortController();
  const pending = fetchMediaLink('https://example.org/audio.wav', controller.signal);
  await jest.advanceTimersByTimeAsync(10);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(jest.getTimerCount()).toBe(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('reports a queue failure from the server', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(response({
    ...status('error'), queue_id: 'q', error: 'ประมวลผลล้มเหลว',
  }) as Response);
  await expect(transcribe(input, () => {})).rejects.toThrow('ถอดโน้ตไม่สำเร็จ');
});

test('queue progress and new projects follow the active language', () => {
  setLang('en');
  try {
    const queued = { ...status('queued'), step: 'queued', position: 2, eta_s: 120 };
    expect(queueProgress(queued, ['queued']).message).toBe('Queue position 2 · About 2 minutes');
    const running = { ...status('running'), eta_s: 2.3 };
    expect(queueProgress(running, ['transcribe']).message).toContain('About 2 seconds');
    for (const eta_s of [null, -2, 0, NaN, Infinity]) {
      expect(queueProgress({ ...running, eta_s }, ['transcribe']).message).not.toContain('About');
    }
    expect(createStarterProject().title).toBe('New phin score (Demo)');
  } finally {
    setLang('th');
  }
});

test('a job the server forgot mid-way is submitted again once, then the 404 is shown', async () => {
  const result = { job_id: 3, sha: 'hash', cached: false, result: { events: [] } };
  const submitted = (id: string) => response({ ...status('queued'), queue_id: id }) as Response;
  const gone = () => response({ detail: 'Queue job not found' }, 404) as Response;
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(submitted('a')).mockResolvedValueOnce(gone())
    .mockResolvedValueOnce(response({ ...status('done'), queue_id: 'b', result }) as Response);
  const recovered = transcribe(input, () => {});
  await jest.runAllTimersAsync();
  await expect(recovered).resolves.toEqual(result);

  fetchMock.mockReset()
    .mockResolvedValueOnce(submitted('c')).mockResolvedValueOnce(gone())
    .mockResolvedValueOnce(submitted('d')).mockResolvedValueOnce(gone());
  const lost = expect(transcribe(input, () => {})).rejects.toThrow('ไม่พบข้อมูลนี้');
  await jest.runAllTimersAsync();
  await lost;
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
