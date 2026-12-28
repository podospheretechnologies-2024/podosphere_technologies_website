import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie.value ? { value: cookie.value } : undefined) }),
}));
vi.mock('@/modules/social/server/approvals/approval.service', () => ({
  approvalService: { verifyPortalSession: vi.fn() },
}));

import { approvalService } from '@/modules/social/server/approvals/approval.service';
import { HttpError } from './http-error';
import { getPortalSession } from './portal-session';

describe('getPortalSession', () => {
  it('marks an ended login, so the portal can offer a new one', async () => {
    const ended = { status: 401, message: 'Please sign in again.', details: { signedOut: true } };
    await expect(getPortalSession()).rejects.toMatchObject(ended);

    cookie.value = 'token';
    const verify = vi.mocked(approvalService.verifyPortalSession);
    verify.mockRejectedValueOnce(new HttpError(401, 'Please sign in again.'));
    await expect(getPortalSession()).rejects.toMatchObject(ended);
    verify.mockRejectedValueOnce(new Error('database is away'));
    await expect(getPortalSession()).rejects.toThrow('database is away');
  });
});
