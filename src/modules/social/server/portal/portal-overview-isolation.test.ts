import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
  });
  return {
    prisma: {
      socialIntegration: model(),
      socialCustomer: model(),
      adAccount: model(),
      socialGoogleAdsAccount: model(),
      socialWhatsAppConnection: model(),
      socialShopifyStore: model(),
      socialInsightDaily: model(),
      socialExternalPost: model(),
      adInsightDaily: model(),
      socialLead: model(),
      socialAdPlanItem: model(),
      socialPortalRequest: model(),
      shopifyDailyMetric: model(),
      socialPost: model(),
      socialClientDocument: model(),
      socialInboxThread: model(),
      organization: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { portalOverviewService, tilesOfOpenTabs } from './portal-overview.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>, callIndex = 0) {
  return (fn.mock.calls[callIndex]?.[0] as { where: Record<string, unknown> }).where;
}

describe('portal overview tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scopes channels, posts, inbox, ads, leads, requests, and goals to session org + client', async () => {
    db.socialCustomer.findFirst.mockResolvedValueOnce({
      portalTabs: null,
      portalGoals: { leadsPerMonth: 100 },
    });

    const dto = await portalOverviewService.get({ organizationId: ORG, customerId: CLIENT_A });

    expect(whereOf(db.socialIntegration.findMany)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(whereOf(db.socialCustomer.findFirst)).toEqual({
      id: CLIENT_A,
      organizationId: ORG,
      deletedAt: null,
    });
    expect(whereOf(db.adAccount.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      isAgencyAccount: false,
    });

    expect(whereOf(db.socialPost.findMany, 0)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
      state: 'QUEUE',
    });
    expect(whereOf(db.socialPost.findMany, 1)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
      state: 'DRAFT',
      approvalStep: 'CLIENT',
    });
    expect(whereOf(db.socialClientDocument.count)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
      status: 'WITH_CLIENT',
    });

    expect(whereOf(db.socialInboxThread.count)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      lastDirection: 'inbound',
      status: 'open',
      closedAt: null,
      hiddenAt: null,
    });

    expect(whereOf(db.socialLead.count, 0)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(whereOf(db.socialLead.count, 1)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(whereOf(db.socialPortalRequest.count)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(whereOf(db.socialAdPlanItem.count)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });

    expect(dto.stats.map((s) => s.id)).toEqual([
      'postsDue',
      'waitingApproval',
      'leads',
      'inboxWaiting',
      'spend30d',
      'followers',
    ]);
  });

  it('omits ad spend tile when portalTabs.adSpendVisible is false', async () => {
    db.socialCustomer.findFirst.mockResolvedValueOnce({
      portalTabs: { adSpendVisible: false },
      portalGoals: null,
    });

    const dto = await portalOverviewService.get({ organizationId: ORG, customerId: CLIENT_A });

    expect(dto.stats.map((s) => s.id)).toEqual([
      'postsDue',
      'waitingApproval',
      'leads',
      'inboxWaiting',
      'followers',
    ]);
    expect(dto.stats.some((s) => s.id === 'spend30d')).toBe(false);
  });

  it('counts posts, not channels, and documents that wait', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([{ id: 'ig' }, { id: 'fb' }]);
    db.socialCustomer.findFirst.mockResolvedValueOnce({ portalGoals: { postsPerMonth: 20 } });
    // `distinct` on the group gives one row per post.
    db.socialPost.findMany.mockImplementation(async ({ where, distinct }) => {
      if (where.releaseId) {
        return [
          { group: 'g1', integrationId: 'ig', releaseId: 'e1' },
          { group: 'g1', integrationId: 'fb', releaseId: 'video9' },
        ];
      }
      return distinct?.[0] === 'group' ? [{ group: 'g1' }, { group: 'g2' }] : Array(4).fill({});
    });
    db.socialClientDocument.count.mockResolvedValueOnce(1);
    const live = (
      integrationId: string,
      externalId: string,
      caption: string | null,
      link = ''
    ) => ({
      integrationId,
      externalId,
      caption,
      permalink: link,
      publishedAt: new Date('2026-12-10T05:00:00Z'),
    });
    db.socialExternalPost.findMany.mockImplementation(async ({ where }) =>
      where.publishedAt
        ? [
            // Made here, on two channels with another text on each.
            live('ig', 'e1', 'Silk #saree'),
            live('fb', 'post5', 'Silk', 'https://www.facebook.com/x/videos/video9/'),
            // Shared to both from the phone.
            live('ig', 'e2', 'New shop'),
            live('fb', 'post6', 'New  shop '),
            // The same text twice on one channel, and one without a text.
            live('ig', 'e3', 'Open today'),
            live('ig', 'e4', 'Open today'),
            live('ig', 'e5', null),
          ]
        : []
    );

    const dto = await portalOverviewService.get({ organizationId: ORG, customerId: CLIENT_A });
    const value = (id: string) => dto.stats.find((stat) => stat.id === id)?.value;
    expect(value('postsDue')).toBe('2');
    expect(value('waitingApproval')).toBe('3');
    expect(dto.goals.find((goal) => goal.id === 'posts')?.current).toBe(5);
    expect(dto.thisMonth.find((item) => item.id === 'posts')?.value).toBe('5');
    db.socialPost.findMany.mockResolvedValue([]);
    db.socialExternalPost.findMany.mockResolvedValue([]);
  });

  it('knows a client with nothing connected, and has no follower number for them', async () => {
    const dto = await portalOverviewService.get({ organizationId: ORG, customerId: CLIENT_A });
    expect(dto.hasAnything).toBe(false);
    expect(dto.stats.find((stat) => stat.id === 'followers')?.value).toBe('—');
  });

  it('shows no tile of a tab the agency has hidden', async () => {
    const dto = await portalOverviewService.get({ organizationId: ORG, customerId: CLIENT_A });
    const open = [{ href: '/portal/overview' }, { href: '/portal/content' }];
    expect(tilesOfOpenTabs(dto.stats, open).map((s) => s.id)).toEqual([
      'postsDue',
      'waitingApproval',
    ]);
  });
});
