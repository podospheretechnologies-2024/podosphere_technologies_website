import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./portal-sales.service', () => ({
  portalSalesService: {
    summary: vi.fn().mockResolvedValue({
      shopify: {
        connected: true,
        shopName: 'Demo',
        currency: 'INR',
        since: '2026-10-19',
        until: '2026-11-17',
        showSpend: true,
        totals: { orders: 10, sales: 1000, spend: 100, roas: 10, roasSince: null, aov: 100 },
        days: [],
      },
      website: {
        connected: true,
        propertyName: 'Acme',
        sessions: 50,
        users: 40,
        conversions: 2,
        days: 30,
        since: '2026-10-19',
        until: '2026-11-17',
      },
    }),
  },
}));
vi.mock('./portal-tabs.service', () => ({
  portalTabsService: {
    getClientFlags: vi.fn().mockResolvedValue({
      hasChannels: false,
      hasAds: true,
      hasShopify: true,
      hasLeadSources: false,
      hasWhatsApp: false,
      portalTabs: { adSpendVisible: true },
    }),
  },
}));
vi.mock('../growth/growth.service', () => ({
  resolveRange: vi
    .fn()
    .mockResolvedValue({ from: '2026-10-19', to: '2026-11-17', label: 'Last 30 days' }),
  getSettings: vi.fn().mockResolvedValue({
    targetRoas: 10,
    targetCpl: null,
    dailyBudget: null,
    budgetCap: null,
    blogsPerMonth: 5,
    reportEveryDays: 15,
    contentSheetUrl: null,
    brandContext: null,
    insightsEnabled: true,
    lastInsightsAt: null,
  }),
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    groupBy: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn(),
    update: vi.fn(),
  });
  return {
    prisma: {
      organization: { findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
      adAccount: model(),
      adInsightDaily: model(),
      shopifyDailyMetric: model(),
      ga4DailyMetric: model(),
      adEntity: model(),
      socialPost: model(),
      socialAdPlanItem: model(),
      socialBlog: model(),
      socialGrowthReport: model(),
      socialBrief: model(),
      socialClientReport: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { getSettings } from '../growth/growth.service';
import { portalGrowthService } from './portal-growth.service';
import { portalGrowthContentService } from './portal-growth-content.service';
import { portalGrowthReportsService } from './portal-growth-reports.service';
import { portalGrowthCampaignsService } from './portal-growth-campaigns.service';
import { portalGrowthBlogsService } from './portal-growth-blogs.service';
import { portalGrowthIdeasService, PORTAL_IDEA_AREA } from './portal-growth-ideas.service';
import { portalSalesService } from './portal-sales.service';
import { portalTabsService } from './portal-tabs.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';
const CLIENT_B = 'client-b';
const APPROVER = 'ap-a';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

const sessionA = {
  approverId: APPROVER,
  organizationId: ORG,
  customerId: CLIENT_A,
  mustChangePassword: false,
};

describe('portal growth overview isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scopes settings, posts, ads, and blogs to session org + client', async () => {
    await portalGrowthService.overview({ organizationId: ORG, customerId: CLIENT_A });
    expect(portalSalesService.summary).toHaveBeenCalledWith(
      { organizationId: ORG, customerId: CLIENT_A },
      expect.any(Object)
    );
    expect(getSettings).toHaveBeenCalledWith(ORG, CLIENT_A);
    expect(whereOf(db.adAccount.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      isAgencyAccount: false,
    });
    expect(whereOf(db.socialPost.findMany)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(whereOf(db.socialAdPlanItem.count)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(whereOf(db.socialBlog.count)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });

  it('does not query client B when loading client A', async () => {
    await portalGrowthService.overview({ organizationId: ORG, customerId: CLIENT_A });
    expect(getSettings).not.toHaveBeenCalledWith(ORG, CLIENT_B);
    expect(JSON.stringify(db.adAccount.findMany.mock.calls)).not.toContain(CLIENT_B);
  });
});

describe('ad spend hidden from the client', () => {
  beforeEach(() => vi.clearAllMocks());

  it('still lists every campaign that ran, without a word on what they cost', async () => {
    vi.mocked(portalTabsService.getClientFlags).mockResolvedValue({
      portalTabs: { adSpendVisible: false },
    } as never);
    db.adAccount.findMany.mockResolvedValue([{ id: 'acc', currency: 'INR' }]);
    const sum = (spend: number, leads: number) => ({
      spend,
      leads,
      purchases: 0,
      purchaseValue: 0,
    });
    db.adInsightDaily.groupBy.mockImplementation(async ({ by }) =>
      by[0] === 'date'
        ? [{ date: new Date('2026-11-01'), _sum: sum(4321, 3) }]
        : [
            { adAccountId: 'acc', entityId: 'reach', _sum: sum(4000, 0) },
            { adAccountId: 'acc', entityId: 'leads', _sum: sum(321, 3) },
            { adAccountId: 'acc', entityId: 'old', _sum: sum(0, 0) },
          ]
    );
    db.adEntity.findMany.mockResolvedValue([
      { externalId: 'reach', name: 'Reach', status: 'ACTIVE' },
      { externalId: 'leads', name: 'Leads', status: 'ACTIVE' },
    ]);
    db.socialAdPlanItem.findMany.mockResolvedValue([
      { id: 'ad', adName: 'Ad', budgetNote: '₹500 per day', createdAt: new Date() },
    ]);
    const session = { organizationId: ORG, customerId: CLIENT_A };
    const { hero, performance } = await portalGrowthService.overview(session);
    expect(performance.ads.campaigns.map((row) => row.name)).toEqual(['Leads', 'Reach']);
    expect(hero).toMatchObject({ targetCpl: null, targetRoas: null, cpl: null });
    expect(JSON.stringify([hero, performance.ads])).not.toMatch(/4321|4000|321/);
    const [ad] = await portalGrowthCampaignsService.list(session);
    expect(ad.budgetNote).toBeNull();

    vi.mocked(portalTabsService.getClientFlags).mockResolvedValue({ portalTabs: null } as never);
    expect((await portalGrowthCampaignsService.list(session))[0].budgetNote).toBe('₹500 per day');
    expect((await portalGrowthService.overview(session)).hero.targetCpl).toBe(200);
    db.adAccount.findMany.mockResolvedValue([]);
  });
});

describe('portal growth content isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists posts only for session org + client', async () => {
    await portalGrowthContentService.summary({ organizationId: ORG, customerId: CLIENT_A });
    expect(whereOf(db.socialPost.findMany)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
      deletedAt: null,
      parentPostId: null,
    });
  });
});

describe('portal growth reports isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists only sent growth reports, for session org + client', async () => {
    await portalGrowthReportsService.list({ organizationId: ORG, customerId: CLIENT_A });
    expect(whereOf(db.socialGrowthReport.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      sentAt: { not: null },
    });
  });

  it('refuses another client growth report id', async () => {
    db.socialGrowthReport.findFirst.mockResolvedValueOnce(null);
    await expect(
      portalGrowthReportsService.getGrowthSummary(
        { organizationId: ORG, customerId: CLIENT_A },
        'report-b'
      )
    ).rejects.toThrow(/not found/i);
    expect(whereOf(db.socialGrowthReport.findFirst)).toEqual({
      id: 'report-b',
      organizationId: ORG,
      customerId: CLIENT_A,
      sentAt: { not: null },
    });
  });
});

describe('portal growth campaigns isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('decide looks up the ad plan only for session org + client', async () => {
    db.socialAdPlanItem.findFirst.mockResolvedValueOnce(null);
    await expect(portalGrowthCampaignsService.decide(sessionA, 'ad-b', 'approved')).rejects.toThrow(
      /not found/i
    );
    expect(whereOf(db.socialAdPlanItem.findFirst)).toEqual({
      id: 'ad-b',
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });
});

describe('portal growth blogs isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does not take a yes, or an idea, from the agency in "login as client"', async () => {
    const preview = { ...sessionA, agencyPreview: true };
    for (const attempt of [
      portalGrowthBlogsService.decide(preview, 'blog-a', 'approve'),
      portalGrowthCampaignsService.decide(preview, 'ad-a', 'approved'),
      portalGrowthIdeasService.create(preview, { ask: 'Haldi looks' }),
    ]) {
      await expect(attempt).rejects.toMatchObject({ status: 403 });
    }
  });

  it('decide looks up the blog only for session org + client', async () => {
    db.socialBlog.findFirst.mockResolvedValueOnce(null);
    await expect(portalGrowthBlogsService.decide(sessionA, 'blog-b', 'approve')).rejects.toThrow(
      /not found/i
    );
    expect(whereOf(db.socialBlog.findFirst)).toEqual({
      id: 'blog-b',
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });
});

describe('portal growth ideas isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists ideas only for session org + client', async () => {
    await portalGrowthIdeasService.list(sessionA);
    expect(whereOf(db.socialBrief.findMany)).toMatchObject({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });

  it('creates idea with session org, client, and approver — never body clientId', async () => {
    db.socialBrief.create.mockResolvedValueOnce({
      id: 'idea-1',
      area: PORTAL_IDEA_AREA,
      ask: 'Try a reel about SPF',
      createdAt: new Date('2026-11-18T00:00:00Z'),
    });
    const idea = await portalGrowthIdeasService.create(sessionA, { ask: 'Try a reel about SPF' });
    expect(db.socialBrief.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: ORG,
          customerId: CLIENT_A,
          createdById: APPROVER,
          area: PORTAL_IDEA_AREA,
          ask: 'Try a reel about SPF',
        }),
      })
    );
    expect(idea.ask).toBe('Try a reel about SPF');
    expect(JSON.stringify(db.socialBrief.create.mock.calls)).not.toContain(CLIENT_B);
  });
});
