import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  socialCustomer: { findMany: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn() },
  socialWhatsAppConnection: { findMany: vi.fn(), findFirst: vi.fn() },
  socialWhatsAppAgencyNotify: { findUnique: vi.fn(), upsert: vi.fn() },
  socialClientMember: { findMany: vi.fn() },
}));
const user = { id: 'user-1', role: 'MEMBER', organization: { id: 'org-1' } };

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: async () => user }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));

import { GET as getNumbers } from './embedded-signup/route';
import { GET, PUT } from './agency-notify/route';

const put = (body: object) =>
  PUT(new Request('http://localhost/x', { method: 'PUT', body: JSON.stringify(body) }) as never);
const templates = {
  reportTemplate: null,
  reportLanguage: null,
  approvalTemplate: null,
  approvalLanguage: null,
  paymentTemplate: null,
  paymentLanguage: null,
};
const reminders = { phone: null, reportEnabled: false, approvalEnabled: false, paymentEnabled: false };

describe('agency WhatsApp settings for a member with the inbox right on one client', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.socialClientMember.findMany.mockResolvedValue([
      { customerId: 'client-a', permissions: ['inbox'] },
      { customerId: 'client-b', permissions: ['view'] },
    ]);
    db.socialCustomer.findMany.mockResolvedValue([]);
    db.socialWhatsAppConnection.findMany.mockResolvedValue([]);
  });

  it('lists only the clients and numbers of that right', async () => {
    const request = new NextRequest('http://localhost/x');
    expect((await GET(request)).status).toBe(200);
    expect(db.socialCustomer.findMany.mock.calls[0][0].where.id).toEqual({ in: ['client-a'] });
    expect((await getNumbers()).status).toBe(200);
    expect(db.socialWhatsAppConnection.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
  });

  it('cannot change the agency templates or another client’s reminders', async () => {
    expect((await put(templates)).status).toBe(403);
    expect((await put({ customerId: 'client-b', ...reminders })).status).toBe(404);
    expect(db.socialWhatsAppAgencyNotify.upsert).not.toHaveBeenCalled();
    expect(db.socialCustomer.updateMany).not.toHaveBeenCalled();
  });
});
