import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/client-scope', () => ({
  singleAssignedCustomerId: (scope: { customerIds: 'all' | 'unassigned' | string[] }) =>
    Array.isArray(scope.customerIds) && scope.customerIds.length === 1
      ? scope.customerIds[0]
      : null,
  socialCustomerIdWhere: (scope: { customerIds: 'all' | 'unassigned' | string[] }) =>
    scope.customerIds === 'all'
      ? {}
      : { id: { in: scope.customerIds === 'unassigned' ? [] : scope.customerIds } },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  return {
    prisma: {
      socialCustomer: model(),
      adAccount: model(),
      adInsightDaily: model(),
      socialGoogleAdsConnection: model(),
      socialGoogleAdsAccount: model(),
      socialSavedAnswer: model(),
      socialIntegration: model(),
      socialInsightDaily: model(),
      socialShopifyStore: model(),
      shopifyDailyMetric: model(),
      socialGa4Property: model(),
      ga4DailyMetric: model(),
      ga4TrafficSnapshot: model(),
      socialBlog: model(),
      socialPost: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { insightsQuerySchema } from './insights.schema';
import { insightsSummary } from './insights.service';
import { sourceState } from './source-state';

const ORG = 'org-a';
const RANGE = { from: '2026-12-01', to: '2026-12-07', label: 'Custom' };
type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const withClients = (...ids: string[]) =>
  db.socialCustomer.findMany.mockResolvedValueOnce(
    ids.map((id) => ({ id, name: `Client ${id}`, clientType: null }))
  );

const run = (customerIds: 'all' | 'unassigned' | string[] = ['a'], includeAds = true) =>
  insightsSummary({ organizationId: ORG, customerIds }, RANGE, {
    includeAds,
    timeZone: 'Asia/Kolkata',
  });

describe('sourceState', () => {
  it('ranks hidden, not connected and broken above missing numbers', () => {
    expect(sourceState({ hidden: true, connected: true, error: true, hasRows: true })).toBe(
      'hidden'
    );
    expect(sourceState({ connected: false, error: true, hasRows: true })).toBe('not_connected');
    expect(sourceState({ connected: true, error: true, hasRows: false })).toBe('error');
    expect(sourceState({ connected: true, error: false, hasRows: false })).toBe('no_data');
    expect(sourceState({ connected: true, error: false, hasRows: true })).toBe('ok');
  });
});

describe('insights query', () => {
  it('refuses lifetime and a custom range without dates', () => {
    expect(insightsQuerySchema.safeParse({ preset: 'life' }).success).toBe(false);
    expect(insightsQuerySchema.safeParse({ preset: 'custom', from: '2026-12-01' }).success).toBe(
      false
    );
    expect(insightsQuerySchema.parse({ client: 'ignored' })).toEqual({ preset: '7d' });
  });
});

describe('insightsSummary', () => {
  beforeEach(() => vi.clearAllMocks());

  it('limits every owned query to the organization and the clients in scope', async () => {
    withClients('a', 'b');
    await run('all');
    expect(db.socialCustomer.findMany.mock.calls[0][0].where).toEqual({
      organizationId: ORG,
      deletedAt: null,
    });
    const owned = [
      db.adAccount.findMany,
      db.socialGoogleAdsAccount.findMany,
      db.socialIntegration.findMany,
      db.socialShopifyStore.findMany,
      db.shopifyDailyMetric.groupBy,
      db.socialGa4Property.findMany,
      db.ga4DailyMetric.groupBy,
      db.socialBlog.groupBy,
      db.socialBlog.findMany,
      db.socialPost.findMany,
    ];
    for (const fn of owned) {
      expect(fn).toHaveBeenCalled();
      for (const [args] of fn.mock.calls) {
        expect(args.where).toMatchObject({ organizationId: ORG, customerId: { in: ['a', 'b'] } });
      }
    }
    // Without an account or a channel in scope their numbers are not queried at all.
    expect(db.adInsightDaily.groupBy).not.toHaveBeenCalled();
    expect(db.socialInsightDaily.groupBy).not.toHaveBeenCalled();
  });

  it('a one-client scope never asks for another client, and unassigned asks for none', async () => {
    withClients('a');
    const one = await run(['a']);
    expect(one.mode).toBe('client');
    expect(db.socialCustomer.findMany.mock.calls[0][0].where.id).toEqual({ in: ['a'] });
    expect(db.socialShopifyStore.findMany.mock.calls[0][0].where.customerId).toEqual({ in: ['a'] });

    vi.clearAllMocks();
    const none = await run('unassigned');
    expect(none.clients).toEqual([]);
    expect(db.socialShopifyStore.findMany).not.toHaveBeenCalled();
  });

  it('counts failed posts per client, once for all channels, and names those of the newest', async () => {
    withClients('a', 'b');
    const failed = (group: string, day: string, provider: string, error = 'Too wide') => ({
      customerId: 'a',
      group,
      publishDate: new Date(day),
      error,
      integration: { name: 'Shop', providerIdentifier: provider },
    });
    db.socialPost.findMany.mockResolvedValueOnce([
      // Ten past midnight on 27 December in India.
      failed('g2', '2026-12-26T18:40:00Z', 'instagram'),
      failed('g2', '2026-12-26T18:40:00Z', 'facebook', 'It may already be live, so check.'),
      failed('g1', '2026-12-20T05:00:00Z', 'linkedin'),
    ]);
    const { clients } = await run(['a', 'b']);
    expect(clients.map((client) => client.failedPosts)).toEqual([
      {
        count: 2,
        lastDay: '2026-12-27',
        lastChannels: [
          { provider: 'instagram', name: 'Shop', mayBeLive: false },
          { provider: 'facebook', name: 'Shop', mayBeLive: true },
        ],
      },
      null,
    ]);
    expect(db.socialPost.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        state: 'ERROR',
        parentPostId: null,
        deletedAt: null,
        customerId: { in: ['a', 'b'] },
      },
      orderBy: [{ publishDate: 'desc' }, { group: 'asc' }],
    });
  });

  it('says how old the saved Google numbers are, and nothing of days that are read when they are opened', async () => {
    withClients('a', 'b');
    db.socialGoogleAdsConnection.findUnique.mockResolvedValueOnce({ lastError: null });
    db.socialGoogleAdsAccount.findMany.mockResolvedValueOnce([
      { id: 'g1', customerId: 'a', currency: 'INR' },
      { id: 'g2', customerId: 'a', currency: 'INR' },
      { id: 'g3', customerId: 'b', currency: 'INR' },
    ]);
    db.socialSavedAnswer.findMany.mockResolvedValueOnce([
      {
        accountId: 'g1',
        readAt: new Date('2026-12-07T09:00:00Z'),
        payload: { from: '2026-09-01' },
      },
      {
        accountId: 'g2',
        readAt: new Date('2026-12-07T06:00:00Z'),
        payload: { from: '2026-12-03' },
      },
    ]);
    const { clients } = await run(['a', 'b']);
    expect(clients[0].googleAds).toMatchObject({
      state: 'ok',
      accounts: 2,
      lastSyncedAt: '2026-12-07T06:00:00.000Z',
      savedFrom: null,
    });
    // Never read yet.
    expect(clients[1].googleAds).toMatchObject({ lastSyncedAt: null, savedFrom: null });
    expect(db.socialSavedAnswer.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: ORG,
      accountId: { in: ['g1', 'g2', 'g3'] },
    });
  });

  it('hides ads and does not even query them for members', async () => {
    withClients('a');
    const { clients, googleAdsConnected } = await run(['a'], false);
    expect(clients[0].metaAds).toMatchObject({ state: 'hidden', spend: null, accounts: [] });
    expect(clients[0].googleAds.state).toBe('hidden');
    expect(googleAdsConnected).toBeNull();
    expect(db.adAccount.findMany).not.toHaveBeenCalled();
    expect(db.socialGoogleAdsConnection.findUnique).not.toHaveBeenCalled();
    expect(db.socialGoogleAdsAccount.findMany).not.toHaveBeenCalled();
  });

  it('says what is not connected and leaves every number empty', async () => {
    withClients('a');
    const { clients, googleAdsConnected } = await run();
    const [client] = clients;
    expect(googleAdsConnected).toBe(false);
    for (const key of ['metaAds', 'googleAds', 'social', 'shopify', 'website'] as const) {
      expect(client[key].state).toBe('not_connected');
      expect(client[key].reason).toBeTruthy();
    }
    expect(client.shopify.sales).toBeNull();
    expect(client.website.sessions).toBeNull();
    expect(client.blogs).toMatchObject({ state: 'no_data', reason: 'No blogs yet.' });
  });

  it('a connected source without rows has no numbers, not zeros', async () => {
    withClients('a');
    db.adAccount.findMany.mockResolvedValueOnce([
      { id: 'acc', customerId: 'a', name: 'Main', currency: 'INR', refreshNeeded: false },
    ]);
    db.socialShopifyStore.findMany.mockResolvedValueOnce([
      {
        customerId: 'a',
        shopDomain: 's.myshopify.com',
        currency: 'INR',
        status: 'active',
        lastError: null,
        lastSyncedAt: null,
        trafficAvailable: null,
      },
    ]);
    const [client] = (await run()).clients;
    expect(client.metaAds).toMatchObject({ state: 'no_data', spend: null, roas: null });
    expect(client.shopify).toMatchObject({
      state: 'no_data',
      sales: null,
      orders: null,
      aov: null,
    });
    expect(client.shopify.reason).toMatch(/No numbers saved/);
  });

  it('reports a rejected store with its reason', async () => {
    withClients('a');
    db.socialShopifyStore.findMany.mockResolvedValueOnce([
      {
        customerId: 'a',
        shopDomain: 's.myshopify.com',
        currency: 'INR',
        status: 'error',
        lastError: 'Token rejected',
        lastSyncedAt: new Date('2026-11-19T00:00:00Z'),
        trafficAvailable: null,
      },
    ]);
    const [client] = (await run()).clients;
    expect(client.shopify).toMatchObject({
      state: 'error',
      sales: null,
      lastSyncedAt: '2026-11-19T00:00:00.000Z',
    });
    expect(client.shopify.reason).toContain('Token rejected');
  });

  it('adds up accounts in one currency and never mixes currencies', async () => {
    const accounts = (second: string) => [
      { id: 'x', customerId: 'a', name: 'X', currency: 'INR', refreshNeeded: false },
      { id: 'y', customerId: 'a', name: 'Y', currency: second, refreshNeeded: false },
    ];
    const sums = ['x', 'y'].map((adAccountId) => ({
      adAccountId,
      _sum: {
        spend: '100.50',
        impressions: BigInt(1000),
        clicks: 10,
        leads: 2,
        purchases: 1,
        purchaseValue: '201',
      },
      _min: { date: new Date('2026-12-01T00:00:00Z') },
    }));

    withClients('a');
    db.adAccount.findMany.mockResolvedValueOnce(accounts('INR'));
    db.adInsightDaily.groupBy.mockResolvedValueOnce(sums);
    const same = (await run()).clients[0].metaAds;
    expect(same).toMatchObject({
      state: 'ok',
      currency: 'INR',
      spend: 201,
      impressions: 2000,
      leads: 4,
      roas: 2,
    });

    withClients('a');
    db.adAccount.findMany.mockResolvedValueOnce(accounts('USD'));
    db.adInsightDaily.groupBy.mockResolvedValueOnce(sums);
    const mixed = (await run()).clients[0].metaAds;
    expect(mixed).toMatchObject({ currency: null, spend: null, roas: null, leads: 4 });
    expect(mixed.accounts.map((a) => a.spend)).toEqual([100.5, 100.5]);
  });

  it('keeps a metric that Meta did not send empty', async () => {
    withClients('a');
    db.socialIntegration.findMany.mockResolvedValueOnce([
      {
        id: 'ig',
        customerId: 'a',
        name: 'page',
        providerIdentifier: 'instagram',
        refreshNeeded: false,
      },
    ]);
    db.socialInsightDaily.findMany.mockResolvedValueOnce([
      { integrationId: 'ig', value: '666', fetchedAt: new Date('2026-12-07T00:00:00Z') },
    ]);
    db.socialInsightDaily.groupBy.mockResolvedValueOnce([
      {
        integrationId: 'ig',
        metric: 'reach',
        _sum: { value: '50' },
        _min: { date: new Date('2026-12-02T00:00:00Z') },
        _max: { fetchedAt: null },
      },
    ]);
    const { social } = (await run()).clients[0];
    expect(social.state).toBe('ok');
    expect(social.channels[0]).toMatchObject({
      followers: 666,
      reach: 50,
      impressions: null,
      websiteClicks: null,
    });
  });

  it('needs fixing for a Meta login, not for one other channel', async () => {
    const social = async (...channels: [provider: string, refreshNeeded: boolean][]) => {
      withClients('a');
      db.socialIntegration.findMany.mockResolvedValueOnce(
        channels.map(([providerIdentifier, refreshNeeded]) => ({
          id: providerIdentifier,
          customerId: 'a',
          name: `My ${providerIdentifier}`,
          providerIdentifier,
          refreshNeeded,
        }))
      );
      db.socialInsightDaily.findMany.mockResolvedValueOnce([
        { integrationId: channels[0][0], value: '6', fetchedAt: new Date('2026-12-07T00:00:00Z') },
      ]);
      return (await run()).clients[0].social;
    };
    const other = await social(['instagram', false], ['youtube', true], ['linkedin-page', true]);
    expect(other).toMatchObject({ state: 'ok', reason: null });
    expect(other.channels.map((row) => row.needsReconnect)).toEqual([false, true, true]);

    const meta = await social(['instagram', false], ['facebook', true], ['youtube', false]);
    expect(meta).toMatchObject({
      state: 'error',
      reason: 'The login expired for My facebook. Reconnect it.',
    });
    // Nothing that works is left.
    expect((await social(['youtube', true])).state).toBe('error');
  });

  it('says from which day numbers are saved when the range starts earlier', async () => {
    const store = {
      customerId: 'a',
      shopDomain: 's.myshopify.com',
      currency: 'INR',
      status: 'active',
      lastError: null,
      lastSyncedAt: null,
      trafficAvailable: null,
    };
    const firstDay = async (day: string) => {
      withClients('a');
      db.socialShopifyStore.findMany.mockResolvedValueOnce([store]);
      db.shopifyDailyMetric.groupBy.mockResolvedValueOnce([
        {
          customerId: 'a',
          _sum: { sales: '10', orders: 1, sessions: null },
          _min: { date: new Date(`${day}T00:00:00Z`) },
        },
      ]);
      return (await run()).clients[0].shopify.savedFrom;
    };
    expect(await firstDay('2026-12-04')).toBe('2026-12-04');
    expect(await firstDay('2026-12-02')).toBeNull();
    expect(await firstDay('2026-12-01')).toBeNull();
  });

  it('takes the last ads sync from recent rows, not from the chosen dates', async () => {
    withClients('a');
    db.adAccount.findMany.mockResolvedValueOnce([
      { id: 'acc', customerId: 'a', name: 'Main', currency: 'INR', refreshNeeded: false },
    ]);
    db.adInsightDaily.groupBy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { adAccountId: 'acc', _max: { fetchedAt: new Date('2026-12-26T03:00:00Z') } },
      ]);
    const { metaAds } = (await run()).clients[0];
    expect(metaAds).toMatchObject({ state: 'no_data', lastSyncedAt: '2026-12-26T03:00:00.000Z' });
    expect(db.adInsightDaily.groupBy.mock.calls[1][0].where.date.lte).toBeUndefined();
  });

  it('counts published blogs by the days of the workspace time zone', async () => {
    withClients('a');
    await run();
    expect(db.socialBlog.groupBy.mock.calls[1][0].where.publishedAt).toEqual({
      gte: new Date('2026-11-30T18:30:00Z'),
      lt: new Date('2026-12-07T18:30:00Z'),
    });
  });

  it('counts blogs by status', async () => {
    withClients('a');
    db.socialBlog.groupBy.mockResolvedValueOnce([
      { customerId: 'a', status: 'draft', _count: { _all: 2 } },
      { customerId: 'a', status: 'changes', _count: { _all: 1 } },
      { customerId: 'a', status: 'published', _count: { _all: 4 } },
      { customerId: 'a', status: 'rejected', _count: { _all: 9 } },
    ]);
    const { blogs } = (await run()).clients[0];
    expect(blogs).toMatchObject({
      state: 'ok',
      drafts: 3,
      published: 4,
      approved: 0,
      publishedInRange: 0,
    });
  });

  it('adds the top pages and form leads of the 30-day snapshot for one client only', async () => {
    withClients('a');
    db.socialGa4Property.findMany.mockResolvedValueOnce([
      { customerId: 'a', propertyId: 'p1', status: 'active' },
    ]);
    const snapshot = {
      customerId: 'a',
      propertyId: 'p1',
      periodStart: new Date('2026-11-27T00:00:00Z'),
      periodEnd: new Date('2026-12-26T00:00:00Z'),
      pages: ['/', '/a', '/b', '/c'].map((path, i) => ({ path, views: 40 - i, users: 1 })),
      events: [
        { name: 'generate_lead', count: 6, users: 5 },
        { name: 'page_view', count: 400, users: 90 },
      ],
    };
    db.ga4TrafficSnapshot.findMany.mockResolvedValueOnce([snapshot]);
    const { clients } = await run(['a']);
    expect(db.ga4TrafficSnapshot.findMany.mock.calls[0][0].where).toEqual({
      organizationId: ORG,
      customerId: { in: ['a'] },
    });
    expect(clients[0].website.last30Days).toEqual({
      from: '2026-11-27',
      to: '2026-12-26',
      formLeads: 6,
      topPages: [
        { path: '/', views: 40 },
        { path: '/a', views: 39 },
        { path: '/b', views: 38 },
      ],
    });

    // Before the first sync with the new columns.
    withClients('a');
    db.socialGa4Property.findMany.mockResolvedValueOnce([
      { customerId: 'a', propertyId: 'p1', status: 'active' },
    ]);
    db.ga4TrafficSnapshot.findMany.mockResolvedValueOnce([
      { ...snapshot, pages: null, events: null },
    ]);
    expect((await run(['a'])).clients[0].website.last30Days).toBeNull();
  });
});
