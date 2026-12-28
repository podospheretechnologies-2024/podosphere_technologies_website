import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { session, prisma } = vi.hoisted(() => {
  const session = {
    selected: 'client-a' as string | undefined,
    memberships: [] as { customerId: string; permissions: string[] }[],
  };
  const prisma = {
    socialClientMember: { findMany: async () => session.memberships },
    socialPost: { findFirst: vi.fn() },
  };
  return { session, prisma };
});

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'podo_client' && session.selected ? { value: session.selected } : undefined,
  }),
  headers: async () => new Headers(),
}));
// Only what is listed here exists: writing anything would throw.
vi.mock('@/shared/lib/prisma', () => ({ prisma }));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/integrations/integration.repository', () => ({
  integrationRepository: { findById: vi.fn() },
}));
vi.mock('@/modules/social/server/integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn().mockResolvedValue('token') },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { integrationRepository } from '@/modules/social/server/integrations/integration.repository';
import { GET } from './route';

const fetchMock = vi.fn();
const post = { id: 'post-1', integrationId: 'channel-1', state: 'PUBLISHED', releaseId: '900' };

function signIn(role: 'ADMIN' | 'MEMBER', organizationId = 'org-a') {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: organizationId },
  } as never);
}

async function numbers(query: Record<string, string>) {
  const url = `https://social.example.com/api/social/analytics/pinterest?${new URLSearchParams(query)}`;
  const response = await GET(new NextRequest(url));
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-27T20:00:00Z'), toFake: ['Date'] });
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  session.selected = 'client-a';
  session.memberships = [{ customerId: 'client-a', permissions: ['view'] }];
  prisma.socialPost.findFirst.mockReset().mockResolvedValue(post);
  vi.mocked(integrationRepository.findById).mockImplementation(
    async (organizationId, id) =>
      (organizationId === 'org-a' && id === 'channel-1'
        ? {
            id,
            customerId: 'client-a',
            name: 'Lamps India',
            providerIdentifier: 'pinterest',
            refreshNeeded: false,
          }
        : null) as never
  );
  signIn('MEMBER');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('numbers of the account', () => {
  it('are of the last 30 days, live', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        all: {
          summary_metrics: { IMPRESSION: 240, SAVE: 20, PIN_CLICK: 37 },
          daily_metrics: [
            { date: '2026-12-26', data_status: 'READY', metrics: { IMPRESSION: 12, SAVE: 0 } },
            { date: '2026-12-27', data_status: 'PROCESSING' },
          ],
        },
      })
    );
    const none = { impressions: null, saves: null, pinClicks: null, outboundClicks: null };
    expect(await numbers({ integrationId: 'channel-1' })).toEqual({
      status: 200,
      body: {
        integrationId: 'channel-1',
        from: '2026-11-28',
        to: '2026-12-27',
        totals: { impressions: 240, saves: 20, pinClicks: 37, outboundClicks: null },
        days: [
          { ...none, date: '2026-12-26', ready: true, impressions: 12, saves: 0 },
          { ...none, date: '2026-12-27', ready: false },
        ],
      },
    });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/v5/user_account/analytics');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start_date: '2026-11-28',
      end_date: '2026-12-27',
      metric_types: 'IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK',
    });
  });

  it.each<Record<string, string>>([
    { integrationId: 'channel-1', days: '91' },
    { integrationId: 'channel-1', days: '0' },
    { integrationId: 'channel-1', days: 'all' },
    { integrationId: 'channel-1', postId: 'post-1' },
    {},
  ])('refuses %j', async (query) => {
    expect(await numbers(query)).toEqual({
      status: 400,
      body: { error: 'Send a postId or an integrationId, and days from 1 to 90' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('numbers of a pin', () => {
  it('are asked for the pin that the post became', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        all: {
          summary_metrics: { IMPRESSION: 5 },
          lifetime_metrics: { TOTAL_COMMENTS: 2, TOTAL_REACTIONS: 3 },
        },
      })
    );
    const { body } = await numbers({ postId: 'post-1', days: '90' });
    expect(body).toMatchObject({ from: '2026-09-29', comments: 2, reactions: 3 });
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/v5/pins/900/analytics');
    expect(prisma.socialPost.findFirst.mock.calls[0][0].where).toEqual({
      id: 'post-1',
      organizationId: 'org-a',
      customerId: { in: ['client-a'] },
      deletedAt: null,
    });
  });

  it('do not exist before the post is out', async () => {
    prisma.socialPost.findFirst.mockResolvedValue({ ...post, state: 'QUEUE', releaseId: null });
    expect((await numbers({ postId: 'post-1' })).status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('who may read them', () => {
  const both: Record<string, string>[] = [{ integrationId: 'channel-1' }, { postId: 'post-1' }];

  it.each(both)('not another client, workspace or a visitor without a login: %j', async (query) => {
    session.memberships = [{ customerId: 'client-b', permissions: ['view', 'reports'] }];
    session.selected = undefined;
    expect((await numbers(query)).status).toBe(404);
    signIn('ADMIN', 'org-b');
    expect((await numbers(query)).status).toBe(404);
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await numbers(query)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('not a post that is out of the scope', async () => {
    prisma.socialPost.findFirst.mockResolvedValue(null);
    expect((await numbers({ postId: 'post-1' })).status).toBe(404);
  });
});
