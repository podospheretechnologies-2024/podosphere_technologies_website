import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { markRefreshNeeded: vi.fn() },
}));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn(async ({ id }: { id: string }) => `token-${id}`) },
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: vi.fn().mockResolvedValue(null) },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findMany: vi.fn() },
    socialPost: { findMany: vi.fn() },
    socialExternalPost: {
      findMany: vi.fn(),
      createMany: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    socialInsightDaily: { findFirst: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { integrationRepository } from '../integrations/integration.repository';
import { integrationService } from '../integrations/integration.service';
import { notificationService } from '../notifications/notification.service';
import { syncLinkedIn } from './linkedin-sync';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const NOW = new Date('2026-12-27T09:00:00Z');
const day = (date: string) => new Date(`${date}T00:00:00Z`);

const fetchMock = vi.fn();
/** Answers by the first matching part of the address, with the login of the request. */
function linkedin(replies: Record<string, (token: string) => [unknown, number?]>) {
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    const token = new Headers(init.headers).get('authorization')!.replace('Bearer ', '');
    const match = Object.keys(replies).find((part) => url.includes(part));
    const [body, status = 200] = match ? replies[match](token) : [{}, 404];
    return new Response(JSON.stringify(body), { status });
  });
}
const urls = () => fetchMock.mock.calls.map(([url]) => String(url));

/** The channels that are synced; the other lists of channels (warnings, clean-up) can differ. */
function channels(...ids: string[]) {
  db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
    where.tokenExpiration ? [] : ids.map((id) => ({ id, internalId: `9${id}` }))
  );
}
/** Saved days as `channel date metric` -> value. */
const saved = () =>
  Object.fromEntries(
    db.socialInsightDaily.upsert.mock.calls.map(([{ create }]) => [
      `${create.integrationId} ${create.date.toISOString().slice(0, 10)} ${create.metric}`,
      create.value,
    ])
  );
const statistics = (start: number, totalShareStatistics: object) => ({
  timeRange: { start, end: start + 86_400_000 },
  totalShareStatistics,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubGlobal('fetch', fetchMock.mockReset());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  channels('1');
  db.socialInsightDaily.findFirst.mockResolvedValue({ date: day('2026-12-27') });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('daily numbers of LinkedIn pages', () => {
  it('saves followers and the totals of each day, and leaves out what LinkedIn does not say', async () => {
    linkedin({
      networkSizes: () => [{ firstDegreeSize: 812 }],
      ShareStatistics: () => [
        {
          elements: [
            statistics(day('2026-12-25').getTime(), {
              impressionCount: 90,
              uniqueImpressionsCount: 40,
              clickCount: 5,
              likeCount: 3,
              commentCount: 0,
              shareCount: 1,
            }),
            statistics(day('2026-12-26').getTime(), { impressionCount: 10 }),
          ],
        },
      ],
    });
    await expect(syncLinkedIn('daily-numbers', { organizationId: 'org-a' })).resolves.toEqual({
      supported: true,
      channels: 1,
    });
    expect(saved()).toEqual({
      '1 2026-12-27 followers': 812,
      '1 2026-12-25 impressions': 90,
      '1 2026-12-25 reach': 40,
      '1 2026-12-25 clicks': 5,
      '1 2026-12-25 likes': 3,
      '1 2026-12-25 comments': 0,
      '1 2026-12-25 shares': 1,
      '1 2026-12-26 impressions': 10,
    });
    expect(urls().find((url) => url.includes('networkSizes'))).toBe(
      'https://api.linkedin.com/rest/networkSizes/urn%3Ali%3Aorganization%3A91?edgeType=COMPANY_FOLLOWED_BY_MEMBER'
    );
    const range = (from: string) => `timeRange:(start:${day(from).getTime()},end:${NOW.getTime()})`;
    expect(urls().join()).toContain(
      `organizationalEntity=urn%3Ali%3Aorganization%3A91&timeIntervals=(${range('2026-12-20')},timeGranularityType:DAY)`
    );

    // A channel that was away for a while gets the days in between too.
    db.socialInsightDaily.findFirst.mockResolvedValue({ date: day('2026-11-20') });
    await syncLinkedIn('daily-numbers', {});
    expect(urls().join()).toContain(range('2026-11-13'));
    expect(db.socialInsightDaily.findFirst).toHaveBeenLastCalledWith({
      where: { integrationId: '1', metric: 'impressions' },
      orderBy: { date: 'desc' },
      select: { date: true },
    });

    // A new channel starts with three months.
    db.socialInsightDaily.findFirst.mockResolvedValue(null);
    await syncLinkedIn('daily-numbers', {});
    expect(urls().join()).toContain(range('2026-09-28'));
  });

  it('only reads company pages, also of one workspace', async () => {
    linkedin({});
    await syncLinkedIn('posts', { organizationId: 'org-a' });
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-a',
      providerIdentifier: { in: ['linkedin-page'] },
      refreshNeeded: false,
      disabled: false,
    });
  });

  it('a page that fails does not stop the next one, nor its own other numbers', async () => {
    channels('1', '2', '3');
    linkedin({
      networkSizes: () => [{ firstDegreeSize: 5 }],
      ShareStatistics: (token) =>
        token === 'token-1'
          ? [{ code: 'ACCESS_DENIED' }, 403]
          : token === 'token-2'
            ? [{ code: 'EXPIRED_ACCESS_TOKEN' }, 401]
            : [{ elements: [statistics(day('2026-12-26').getTime(), { impressionCount: 7 })] }],
    });
    await expect(syncLinkedIn('daily-numbers', {})).resolves.toMatchObject({ channels: 3 });
    expect(saved()).toEqual({
      '1 2026-12-27 followers': 5,
      '2 2026-12-27 followers': 5,
      '3 2026-12-27 followers': 5,
      '3 2026-12-26 impressions': 7,
    });
    expect(vi.mocked(integrationRepository.markRefreshNeeded).mock.calls).toEqual([['2']]);
  });

  it('forgets the numbers of pages after a year', async () => {
    linkedin({});
    channels('1', '2');
    await syncLinkedIn('daily-numbers', { organizationId: 'org-a' });
    const integrationId = { in: ['1', '2'] };
    const cutoff = { lt: new Date('2025-12-27T09:00:00Z') };
    expect(db.socialInsightDaily.deleteMany).toHaveBeenCalledWith({
      where: { integrationId, date: cutoff },
    });
    expect(db.socialExternalPost.deleteMany).toHaveBeenCalledWith({
      where: { integrationId, publishedAt: cutoff },
    });
    // Paused channels too, but never another platform.
    expect(db.socialIntegration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-a', providerIdentifier: 'linkedin-page' },
      })
    );
  });
});

describe('numbers of our own posts', () => {
  it('get a row without asking LinkedIn', async () => {
    const publishDate = new Date('2026-12-20T10:00:00Z');
    db.socialPost.findMany.mockResolvedValue([
      { releaseId: 'urn:li:share:1', releaseUrl: 'https://l.test/1', content: 'Hi', publishDate },
    ]);
    await syncLinkedIn('posts', {});
    expect(db.socialExternalPost.createMany).toHaveBeenCalledWith({
      data: [
        {
          integrationId: '1',
          externalId: 'urn:li:share:1',
          type: 'post',
          caption: 'Hi',
          permalink: 'https://l.test/1',
          publishedAt: publishDate,
        },
      ],
      skipDuplicates: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('are read per kind of post; unknown is null and a post without any traffic is 0', async () => {
    db.socialExternalPost.findMany.mockResolvedValue([
      { id: 'a', externalId: 'urn:li:share:1' },
      { id: 'b', externalId: 'urn:li:share:2' },
      { id: 'c', externalId: 'urn:li:ugcPost:3' },
    ]);
    linkedin({
      'shares=List(urn%3Ali%3Ashare%3A1,urn%3Ali%3Ashare%3A2)': () => [
        {
          elements: [
            {
              share: 'urn:li:share:1',
              totalShareStatistics: {
                impressionCount: 50,
                clickCount: 4,
                likeCount: 2,
                shareCount: 1,
              },
            },
          ],
        },
      ],
      'ugcPosts=List(urn%3Ali%3AugcPost%3A3)': () => [{ status: 'odd' }],
    });
    await syncLinkedIn('post-metrics', {});
    const updates = db.socialExternalPost.update.mock.calls.map(([{ where, data }]) => [
      where.id,
      data,
    ]);
    expect(updates).toEqual([
      [
        'a',
        {
          impressions: 50,
          reach: null,
          clicks: 4,
          likes: 2,
          comments: null,
          shares: 1,
          engagement: 3,
          metricsAt: NOW,
        },
      ],
      [
        'b',
        {
          impressions: 0,
          reach: 0,
          clicks: 0,
          likes: 0,
          comments: 0,
          shares: 0,
          engagement: 0,
          metricsAt: NOW,
        },
      ],
    ]);
  });

  it('keeps the numbers of a post that LinkedIn leaves out later', async () => {
    db.socialExternalPost.findMany.mockResolvedValue([
      { id: 'a', externalId: 'urn:li:share:1', metricsAt: new Date('2026-12-26T09:00:00Z') },
      { id: 'b', externalId: 'urn:li:share:2', metricsAt: null },
    ]);
    linkedin({ 'shares=': () => [{ elements: [] }] });
    await syncLinkedIn('post-metrics', {});
    expect(db.socialExternalPost.update.mock.calls.map(([{ where }]) => where.id)).toEqual(['b']);
  });

  it('does not ask for a login when there is nothing to read', async () => {
    db.socialExternalPost.findMany.mockResolvedValue([]);
    await syncLinkedIn('post-metrics', {});
    expect(integrationService.getAccessToken).not.toHaveBeenCalled();
  });
});

describe('a login that ends soon', () => {
  it('is announced a week ahead, for profiles and pages, once per login', async () => {
    linkedin({});
    db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
      where.tokenExpiration
        ? [
            {
              organizationId: 'org-a',
              customerId: 'client-a',
              name: 'Lamps',
              tokenExpiration: new Date('2027-01-01T20:00:00Z'),
            },
          ]
        : []
    );
    await syncLinkedIn('daily-numbers', {});
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toMatchObject({
      providerIdentifier: { in: ['linkedin', 'linkedin-page'] },
      refreshToken: null,
      refreshNeeded: false,
      tokenExpiration: { gt: NOW, lt: new Date('2027-01-03T09:00:00Z') },
    });
    const [[alert]] = vi.mocked(notificationService.create).mock.calls;
    expect(alert).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      dedupeHours: 192,
    });
    expect(alert.content).toMatch(/"Lamps" ends on 2 January\. Reconnect/);
    expect(alert.dedupePrefix).toBe(alert.content);
  });
});
