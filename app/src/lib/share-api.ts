import { Platform } from 'react-native';

import { cloudStorageRequest, getApiBase, type CommunitySection } from './api';

export type SharedLinkSnapshot = {
  instrument: 'phin' | 'guitar';
  sections: CommunitySection[];
};

export type CreateSharedLinkInput = {
  project_id: string;
  title: string;
  instrument: 'phin' | 'guitar';
  snapshot: SharedLinkSnapshot;
};

export type SharedLinkRecord = {
  token: string;
  project_id?: string;
  title: string;
  instrument: 'phin' | 'guitar';
  author_name?: string;
  snapshot: SharedLinkSnapshot;
  created_at?: number;
};

export class SharedLinkError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'SharedLinkError';
    this.status = status;
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown; error?: unknown };
    if (typeof body.detail === 'string' && body.detail) return body.detail;
    if (typeof body.error === 'string' && body.error) return body.error;
  } catch {
    /* non-JSON response */
  }
  return fallback;
}

export async function createSharedLink(input: CreateSharedLinkInput): Promise<SharedLinkRecord> {
  const res = await cloudStorageRequest('/api/shared-links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const msg = await parseErrorMessage(res, `สร้างลิงก์แชร์ไม่สำเร็จ (${res.status})`);
    throw new SharedLinkError(msg, res.status);
  }
  return res.json() as Promise<SharedLinkRecord>;
}

export async function getSharedLink(token: string): Promise<SharedLinkRecord> {
  const clean = token.trim();
  if (!clean) throw new SharedLinkError('ไม่พบรหัสลิงก์แชร์', 404);
  const base = getApiBase();
  if (!base && Platform.OS !== 'web') {
    throw new SharedLinkError('ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์');
  }
  const url = `${base}/api/shared-links/${encodeURIComponent(clean)}`;
  const res = await fetch(url, { method: 'GET', redirect: 'error' });
  if (res.status === 410) {
    throw new SharedLinkError('ลิงก์นี้ถูกยกเลิกแล้ว', 410);
  }
  if (res.status === 404) {
    throw new SharedLinkError('ไม่พบลิงก์นี้ หรือถูกยกเลิกแล้ว', 404);
  }
  if (!res.ok) {
    const msg = await parseErrorMessage(res, `โหลดลิงก์แชร์ไม่สำเร็จ (${res.status})`);
    throw new SharedLinkError(msg, res.status);
  }
  return res.json() as Promise<SharedLinkRecord>;
}

export async function revokeSharedLink(token: string): Promise<void> {
  const clean = token.trim();
  if (!clean) return;
  const res = await cloudStorageRequest(`/api/shared-links/${encodeURIComponent(clean)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const msg = await parseErrorMessage(res, `ยกเลิกลิงก์ไม่สำเร็จ (${res.status})`);
    throw new SharedLinkError(msg, res.status);
  }
}
