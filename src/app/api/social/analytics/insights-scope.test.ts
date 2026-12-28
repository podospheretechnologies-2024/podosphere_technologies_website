import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { checkMetaAccess, checkMetaAccessOf } = vi.hoisted(() => ({
  checkMetaAccess: vi.fn(),
  checkMetaAccessOf: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/ai/claude.client', () => ({ isClaudeConfigured: () => false }));
vi.mock('@/modules/social/server/analytics/meta-access', () => ({
  checkMetaAccess,
  checkMetaAccessOf,
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    groupBy: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
  });
  return {
    prisma: {
      organization: model(),
      socialClientMember: {
        findMany: async () => [{ customerId: 'client-a', permissions: ['view'] }],
      },
      socialIntegration: model(),
      socialInsightDaily: model(),
      socialAudienceSnapshot: model(),
      socialCompetitor: model(),
    },
  };
});

import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { GET as audience } from './audience/route';
import { POST as checkAgain } from './meta-access/route';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const channel = {
  id: 'ig',
  name: 'Shop',
  providerIdentifier: 'instagram',
  internalId: '17',
  accessToken: 'encrypted-token',
  refreshNeeded: false,
  additionalSettings: { facebookPageId: 'page-1' },
};
const access = { tokenValid: true, missing: [], reason: 'ok' };

function signInAs(role: 'ADMIN' | 'MEMBER') {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
}
const check = (body: object = { integrationId: 'ig' }) =>
  checkAgain(
    new NextRequest('https://social.example.com/api/social/analytics/meta-access', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  checkMetaAccess.mockResolvedValue(access);
  checkMetaAccessOf.mockResolvedValue(new Map([['ig', access]]));
});

describe('GET audience', () => {
  it("reads only the member's clients and sends no token", async () => {
    signInAs('MEMBER');
    db.socialIntegration.findMany.mockResolvedValue([channel]);
    db.socialAudienceSnapshot.findMany.mockResolvedValue([
      {
        integrationId: 'ig',
        month: new Date('2026-12-01'),
        kind: 'follower',
        breakdown: 'city',
        rows: [{ key: 'Jaipur, Rajasthan', value: 90 }, { broken: true }],
      },
    ]);
    db.socialInsightDaily.groupBy.mockResolvedValue([
      { integrationId: 'ig', metric: 'reach.followers', _sum: { value: 40 } },
    ]);
    const text = await (await audience()).text();
    expect(text).not.toMatch(/encrypted-token|page-1/);
    expect(JSON.parse(text).integrations).toEqual([
      {
        id: 'ig',
        name: 'Shop',
        providerIdentifier: 'instagram',
        followers: 0,
        access,
        demographics: {
          follower: {
            month: '2026-12-01',
            age: [],
            gender: [],
            ageGender: [],
            city: [{ key: 'Jaipur, Rajasthan', value: 90 }],
            country: [],
          },
          engaged: null,
          last30Days: { 'reach.followers': 40 },
        },
      },
    ]);
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
      customerId: { in: ['client-a'] },
      deletedAt: null,
      disabled: false,
    });
    expect(db.socialAudienceSnapshot.findMany.mock.calls[0][0].where).toEqual({
      integrationId: { in: ['ig'] },
    });
  });
});

describe('POST meta-access', () => {
  it('is for owners and admins', async () => {
    signInAs('MEMBER');
    expect((await check()).status).toBe(403);
    expect(checkMetaAccess).not.toHaveBeenCalled();
  });

  it('checks a channel of the own workspace again', async () => {
    signInAs('ADMIN');
    db.socialIntegration.findFirst.mockResolvedValue(channel);
    const response = await check();
    expect(await response.json()).toEqual(access);
    expect(checkMetaAccess).toHaveBeenCalledWith(channel, { force: true });
    expect(db.socialIntegration.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'ig',
      organizationId: 'org-a',
    });
  });

  it('does not know a channel of another workspace, and wants an id', async () => {
    signInAs('ADMIN');
    db.socialIntegration.findFirst.mockResolvedValue(null);
    expect((await check()).status).toBe(404);
    expect((await check({})).status).toBe(400);
    expect(checkMetaAccess).not.toHaveBeenCalled();
  });
});
