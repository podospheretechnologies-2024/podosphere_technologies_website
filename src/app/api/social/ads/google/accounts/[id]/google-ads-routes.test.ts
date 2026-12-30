import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  role: 'ADMIN',
  permissions: ['view'] as string[],
  ownOnly: false,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'podo_client' ? { value: 'client-a' } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [
        {
          customerId: 'client-a',
          permissions: session.permissions,
          customer: {
            chatAssignSettings: { ownOnly: session.ownOnly, membersSeeUnassigned: false },
          },
        },
      ],
    },
    socialCustomer: { findFirst: async () => ({ id: 'client-a' }) },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({
  getCurrentUser: async () => ({
    id: 'user-1',
    role: session.role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  }),
}));
vi.mock('@/shared/server/current-organization', () => ({
  getCurrentOrganization: async () => ({ id: 'org-a' }),
}));
vi.mock('@/modules/social/server/google-ads/google-ads-write.service', () => ({
  googleAdsWriteService: {
    setStatus: vi.fn(async () => ({})),
    changeDailyBudget: vi.fn(async () => ({})),
    excludeTerm: vi.fn(async () => ({})),
    changeLog: vi.fn(async () => []),
  },
}));
vi.mock('@/modules/social/server/google-ads/google-ads-report.service', () => ({
  googleAdsReport: vi.fn(async () => ({ rows: [], note: null })),
}));
vi.mock('@/modules/social/server/google-ads/google-ads.service', () => ({
  googleAdsService: { overview: vi.fn(async () => ({})) },
}));

import { googleAdsReport } from '@/modules/social/server/google-ads/google-ads-report.service';
import { googleAdsWriteService } from '@/modules/social/server/google-ads/google-ads-write.service';
import { googleAdsService } from '@/modules/social/server/google-ads/google-ads.service';
import { POST as budget } from './budget/route';
import { GET as changeLog } from './change-log/route';
import { POST as excludeTerm } from './exclude-term/route';
import { GET as report } from './report/route';
import { GET as overview } from './route';
import { POST as status } from './status/route';

const ID = '1234567890';
const ctx = { params: Promise.resolve({ id: ID }) };
const base = `https://social.example.com/api/social/ads/google/accounts/${ID}`;

const ROUTES = [
  ['status', status, { kind: 'ad_group', id: '20', status: 'ACTIVE' }, 'setStatus'],
  ['budget', budget, { id: '10', amount: 360, expectedCurrent: 300 }, 'changeDailyBudget'],
  ['exclude-term', excludeTerm, { level: 'campaign', id: '10', term: 'free' }, 'excludeTerm'],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  session.role = 'ADMIN';
  session.ownOnly = false;
});

describe.each(ROUTES)('POST %s', (name, POST, body, method) => {
  const run = (payload: unknown) =>
    POST(
      new NextRequest(`${base}/${name}`, { method: 'POST', body: JSON.stringify(payload) }),
      ctx
    );

  it('refuses a member with every ads right', async () => {
    session.role = 'MEMBER';
    session.permissions = ['view', 'ads_view', 'ads_manage'];
    expect((await run({ ...body, confirm: true })).status).toBe(403);
    expect(googleAdsWriteService[method]).not.toHaveBeenCalled();
  });

  it('changes nothing without the yes of the person', async () => {
    for (const payload of [body, { ...body, confirm: false }, { ...body, confirm: 'true' }]) {
      expect((await run(payload)).status).toBe(400);
    }
    expect(googleAdsWriteService[method]).not.toHaveBeenCalled();
  });

  it('runs for an admin who confirmed, with that person in the log', async () => {
    expect((await run({ ...body, confirm: true })).status).toBe(200);
    expect(vi.mocked(googleAdsWriteService[method]).mock.calls[0].slice(1, 3)).toEqual([
      ID,
      'user-1',
    ]);
  });

  it('refuses an id that is not a number, so it cannot change the query', async () => {
    expect((await run({ ...body, confirm: true, id: '10 OR 1' })).status).toBe(400);
    expect(googleAdsWriteService[method]).not.toHaveBeenCalled();
  });
});

describe('excluded term', () => {
  const run = (term: string, more = {}) =>
    excludeTerm(
      new NextRequest(`${base}/exclude-term`, {
        method: 'POST',
        body: JSON.stringify({ level: 'campaign', id: '10', term, confirm: true, ...more }),
      }),
      ctx
    );

  it('is an exact match unless the person chose otherwise, and never broad', async () => {
    await run(' free sweets ');
    expect(vi.mocked(googleAdsWriteService.excludeTerm).mock.calls[0][3]).toMatchObject({
      term: 'free sweets',
      matchType: 'EXACT',
    });
    expect((await run('free', { matchType: 'BROAD' })).status).toBe(400);
  });

  it('is at most 80 characters and 10 words', async () => {
    expect((await run('x'.repeat(81))).status).toBe(400);
    expect((await run('a b c d e f g h i j k')).status).toBe(400);
    expect((await run('a b c d e f g h i j')).status).toBe(200);
  });
});

describe('reading', () => {
  const read = (view: string) => report(new NextRequest(`${base}/report?view=${view}`), ctx);

  it('needs the ads right, and for form answers the leads right as well', async () => {
    session.role = 'MEMBER';
    session.permissions = ['view'];
    expect((await read('keywords')).status).toBeGreaterThanOrEqual(403);
    expect((await changeLog(new NextRequest(`${base}/change-log`), ctx)).status).toBeGreaterThan(
      399
    );
    session.permissions = ['view', 'ads_view'];
    expect((await read('leads')).status).toBe(403);
    expect(googleAdsReport).not.toHaveBeenCalled();
    expect((await read('keywords')).status).toBe(200);
    session.permissions = ['view', 'ads_view', 'leads'];
    expect((await read('leads')).status).toBe(200);
    // Google's list holds everyone's leads, not only this person's own.
    session.ownOnly = true;
    expect((await read('leads')).status).toBe(403);
    expect((await read('keywords')).status).toBe(200);
    expect(vi.mocked(googleAdsReport).mock.calls[1][0]).toEqual({
      organizationId: 'org-a',
      customerIds: ['client-a'],
    });
  });

  it('asks Google only for Refresh', async () => {
    const dates = 'since=2026-12-01&until=2026-12-03';
    const get = (query: string) => overview(new NextRequest(`${base}?${dates}${query}`), ctx);
    await get('');
    await get('&fresh=1');
    await read('keywords');
    await read('keywords&fresh=1');
    const fresh = [
      ...vi.mocked(googleAdsService.overview).mock.calls.map((call) => call[3]),
      ...vi.mocked(googleAdsReport).mock.calls.map((call) => call[4]),
    ];
    expect(fresh).toEqual([{ fresh: false }, { fresh: true }, { fresh: false }, { fresh: true }]);
  });

  it('refuses a table that does not exist', async () => {
    expect((await read('billing')).status).toBe(400);
  });
});
