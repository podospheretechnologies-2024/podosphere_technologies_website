import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ role: 'ADMIN' }));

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
      // Even a member with every ads right only looks.
      findMany: async () => [
        { customerId: 'client-a', permissions: ['ads_view', 'ads_manage', 'view'] },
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
vi.mock('@/modules/social/server/ads/ads-write.service', () => ({
  adsWriteService: {
    setEntityStatus: vi.fn(async () => ({})),
    changeDailyBudget: vi.fn(async () => ({})),
    rename: vi.fn(async () => ({})),
    duplicate: vi.fn(async () => ({})),
    createLeadCampaign: vi.fn(async () => ({})),
  },
}));

import { adsWriteService } from '@/modules/social/server/ads/ads-write.service';
import { POST as budget } from './budget/route';
import { POST as duplicate } from './duplicate/route';
import { POST as leadCampaign } from './lead-campaign/route';
import { POST as rename } from './rename/route';
import { POST as status } from './status/route';

const requestId = '3f0c1f5e-52a3-4f0b-9a55-0a6a3a3f3b11';
const target = { kind: 'campaign', id: '10' };
const ROUTES = [
  ['status', status, { kind: 'campaign', ids: ['10'], status: 'ACTIVE' }, 'setEntityStatus'],
  ['budget', budget, { ...target, amount: 360, expectedCurrent: 300 }, 'changeDailyBudget'],
  ['rename', rename, { ...target, name: 'New' }, 'rename'],
  ['duplicate', duplicate, { ...target, requestId }, 'duplicate'],
  [
    'lead-campaign',
    leadCampaign,
    {
      requestId,
      pageId: '1',
      formId: '2',
      name: 'Leads',
      dailyBudget: 300,
      countries: ['IN'],
      ageMin: 18,
      ageMax: 65,
      message: 'Text',
      headline: 'Head',
      mediaId: 'm',
      button: 'SIGN_UP',
      notSpecialCategory: true,
    },
    'createLeadCampaign',
  ],
] as const;

describe.each(ROUTES)('POST %s', (name, POST, body, method) => {
  const run = (payload: unknown) =>
    POST(
      new NextRequest(`https://social.example.com/api/social/ads/accounts/act_1/${name}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ id: 'act_1' }) }
    );

  beforeEach(() => {
    vi.clearAllMocks();
    session.role = 'ADMIN';
  });

  it('refuses a member', async () => {
    session.role = 'MEMBER';
    expect((await run({ ...body, confirm: true })).status).toBe(403);
    expect(adsWriteService[method]).not.toHaveBeenCalled();
  });

  it('changes nothing without the yes of the person', async () => {
    for (const payload of [body, { ...body, confirm: false }, { ...body, confirm: 'true' }]) {
      expect((await run(payload)).status).toBe(400);
    }
    expect(adsWriteService[method]).not.toHaveBeenCalled();
  });

  it('runs for an admin who confirmed, with that person in the log', async () => {
    expect((await run({ ...body, confirm: true })).status).toBe(200);
    expect(vi.mocked(adsWriteService[method]).mock.calls[0].slice(1, 3)).toEqual([
      'act_1',
      'user-1',
    ]);
  });

  it('refuses an id that is not a number, so it cannot change the Graph path', async () => {
    const bad = { ...body, confirm: true, id: '10/adsets', ids: ['10?x=1'], pageId: 'me' };
    expect((await run(bad)).status).toBe(400);
    expect(adsWriteService[method]).not.toHaveBeenCalled();
  });
});

it('creates no lead campaign without the tick about special ad categories', async () => {
  session.role = 'ADMIN';
  vi.clearAllMocks();
  for (const notSpecialCategory of [undefined, false]) {
    const response = await leadCampaign(
      new NextRequest('https://social.example.com/api/social/ads/accounts/act_1/lead-campaign', {
        method: 'POST',
        body: JSON.stringify({ ...ROUTES[4][2], notSpecialCategory, confirm: true }),
      }),
      { params: Promise.resolve({ id: 'act_1' }) }
    );
    expect(response.status).toBe(400);
  }
  expect(adsWriteService.createLeadCampaign).not.toHaveBeenCalled();
});
