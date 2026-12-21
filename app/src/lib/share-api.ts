import { currentText } from '@/lib/v13/i18n';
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

export async function createSharedLink(input: CreateSharedLinkInput): Promise<SharedLinkRecord> {
  const res = await cloudStorageRequest('/api/shared-links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const msg = currentText('createShareFailed');
    throw new SharedLinkError(msg, res.status);
  }
  return res.json() as Promise<SharedLinkRecord>;
}

export async function getSharedLink(token: string): Promise<SharedLinkRecord> {
  const clean = token.trim();
  if (!clean) throw new SharedLinkError(currentText('sharingShareTokenMissing'), 404);
  const base = getApiBase();
  if (!base && Platform.OS !== 'web') {
    throw new SharedLinkError(currentText('errConnect'));
  }
  const url = `${base}/api/shared-links/${encodeURIComponent(clean)}`;
  const res = await fetch(url, { method: 'GET', redirect: 'error' });
  if (res.status === 410) {
    throw new SharedLinkError(currentText('sharingTheOwnerRevokedThisLink'), 410);
  }
  if (res.status === 404) {
    throw new SharedLinkError(currentText('sharingTheLinkMayHaveBeen'), 404);
  }
  if (!res.ok) {
    const msg = currentText('sharingCouldNotLoadShareLink');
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
    const msg = currentText('sharingCouldNotRevokeTheLink');
    throw new SharedLinkError(msg, res.status);
  }
}
