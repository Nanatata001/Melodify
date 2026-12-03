const mockApiRequest = jest.fn();
const mockRevisionGet = jest.fn();
const mockRevisionSet = jest.fn();
const mockBackup = jest.fn();
let mockGeneration = 1;
let mockUser: { email: string } | null = { email: 'a@example.org' };
let mockServer = 'https://example.org';
let mockHasToken = true;
let mockProjects: Record<string, unknown> = {};
let mockSections: Record<string, unknown> = {};

jest.mock('@/lib/api', () => ({
  cloudStorageRequest: (...args: unknown[]) => mockApiRequest(...args),
  getApiBase: () => mockServer,
  getSessionGeneration: () => mockGeneration,
  hasToken: () => mockHasToken,
}));
jest.mock('../src/lib/cloud-revisions', () => ({ cloudRevisions: {
  get: (...args: unknown[]) => mockRevisionGet(...args), set: (...args: unknown[]) => mockRevisionSet(...args),
} }));
jest.mock('@/lib/music', () => ({ reserveNoteIds: jest.fn() }));
jest.mock('@/state/store', () => ({ getState: () => ({ user: mockUser, projects: mockProjects, sections: mockSections }), setState: jest.fn() }));
jest.mock('../src/lib/project-cloud-service', () => ({ backupProject: (...args: unknown[]) => mockBackup(...args), restoreProjects: jest.fn() }));

beforeEach(() => {
  jest.resetModules(); mockApiRequest.mockReset(); mockRevisionGet.mockReset(); mockRevisionSet.mockReset(); mockBackup.mockReset();
  mockGeneration = 1; mockUser = { email: 'a@example.org' }; mockServer = 'https://example.org'; mockHasToken = true;
  mockProjects = {}; mockSections = {};
  delete process.env.EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP;
});

test('disabled by default and does not request identity or storage', async () => {
  const cloud = require('../src/lib/cloud-backup') as typeof import('../src/lib/cloud-backup');
  expect(cloud.CLOUD_BACKUP_ENABLED).toBe(false);
  await expect(cloud.restoreCloudProjects()).rejects.toThrow();
  expect(mockApiRequest).not.toHaveBeenCalled();
});

test('rejects identity response if account switches while it is in flight', async () => {
  process.env.EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP = 'true';
  mockApiRequest.mockImplementationOnce(async () => {
    mockGeneration++;
    return { ok: true, json: async () => ({ owner: 'google:old', kind: 'cookie' }) };
  });
  const cloud = require('../src/lib/cloud-backup') as typeof import('../src/lib/cloud-backup');
  await expect(cloud.restoreCloudProjects()).rejects.toThrow('บัญชีเปลี่ยนไป');
  expect(mockApiRequest).toHaveBeenCalledTimes(1);
  expect(mockRevisionGet).not.toHaveBeenCalled();
  expect(mockRevisionSet).not.toHaveBeenCalled();
});

test('does not accept a storage identity without verified owner and session kind', async () => {
  process.env.EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP = 'true';
  mockApiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ owner: '', kind: 'cookie' }) });
  const cloud = require('../src/lib/cloud-backup') as typeof import('../src/lib/cloud-backup');
  await expect(cloud.restoreCloudProjects()).rejects.toThrow('ตรวจสอบบัญชี');
  expect(mockApiRequest).toHaveBeenCalledTimes(1);
});

test('reports when project changed while an earlier snapshot was being backed up', async () => {
  process.env.EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP = 'true';
  mockProjects = { p1: { id: 'p1', name: 'ก่อนแก้', instrument: 'phin', songLen: 0, sectionIds: [],
    updatedAt: 1, cover: ['#123', '#456'], share: { vis: 'private', token: null, revokedTokens: [] } } };
  mockApiRequest.mockResolvedValueOnce({ ok: true, json: async () => ({ owner: 'google:a', kind: 'cookie' }) });
  mockBackup.mockImplementationOnce(async () => {
    mockProjects = { p1: { ...(mockProjects.p1 as object), name: 'แก้ภายหลัง', updatedAt: 2 } };
    return { status: 'saved', revision: 1 };
  });
  const cloud = require('../src/lib/cloud-backup') as typeof import('../src/lib/cloud-backup');
  expect(await cloud.backupCurrentProject('p1')).toEqual({ status: 'saved_older', revision: 1 });
});
