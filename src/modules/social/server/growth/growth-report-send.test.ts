import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = {
  id: string;
  organizationId: string;
  customerId: string;
  title: string;
  periodStart: Date;
  periodEnd: Date;
  summary: string;
  createdAt: Date;
  sentAt: Date | null;
  sentById: string | null;
};

const mocks = vi.hoisted(() => ({
  reports: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  sendEmail: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: async () => ({ timeZone: 'Asia/Kolkata' }) },
    socialGrowthReport: mocks.reports,
    socialClientReport: { findMany: async () => [] },
    socialShopifyStore: { findFirst: async () => null },
    socialTask: { findMany: async () => [] },
    socialGrowthInsight: { findMany: async () => [] },
    adAccount: { findMany: async () => [] },
    shopifyDailyMetric: { findMany: async () => [] },
    ga4DailyMetric: { findMany: async () => [] },
    socialPost: { count: async () => 0 },
    socialAdPlanItem: { count: async () => 0 },
    socialBlog: { count: async () => 0 },
  },
}));
vi.mock('@/shared/server/mailer', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('./tasks.service', () => ({ tasksService: {}, TASK_AREAS: ['ads', 'other'] }));
vi.mock('./shopify.client', () => ({ createArticle: vi.fn(), listBlogs: vi.fn() }));
vi.mock('./shopify.service', () => ({ resolveStoreToken: vi.fn() }));
vi.mock('../ai/claude.client', () => ({ askAI: vi.fn().mockRejectedValue(new Error('no key')) }));
vi.mock('./growth.service', () => ({
  getSettings: async () => ({ reportEveryDays: 15, targetRoas: 10, targetCpl: null }),
  overview: async () => ({ totals: {} }),
  resolveRange: async () => ({ from: '2026-12-01', to: '2026-12-26', label: 'Last 30 days' }),
}));
vi.mock('../portal/portal-sales.service', () => ({
  portalSalesService: {
    summary: async () => ({
      shopify: { connected: false, currency: 'INR', since: '', until: '', totals: {}, days: [] },
      website: null,
    }),
  },
}));
vi.mock('../portal/portal-tabs.service', () => ({
  portalTabsService: { getClientFlags: async () => ({ hasAds: true, portalTabs: {} }) },
}));

import { portalGrowthReportsService } from '../portal/portal-growth-reports.service';
import { portalGrowthService } from '../portal/portal-growth.service';
import { generateGrowthReport } from './growth-ai.service';
import { growthReportsService } from './records.service';

const ORG = 'org-a';
const CLIENT = 'client-a';
const session = { organizationId: ORG, customerId: CLIENT };
let rows: Row[];

function addReport(over: Partial<Row> = {}): Row {
  const row: Row = {
    id: 'report-1',
    organizationId: ORG,
    customerId: CLIENT,
    title: '15-day report',
    periodStart: new Date('2027-01-01'),
    periodEnd: new Date('2027-01-15'),
    summary: 'Internal until sent',
    createdAt: new Date(),
    sentAt: null,
    sentById: null,
    ...over,
  };
  rows.push(row);
  return row;
}

/** Enough of Prisma's `where` for the filters used here. */
function find(where: Record<string, unknown>): Row[] {
  return rows.filter((row) =>
    Object.entries(where).every(([key, wanted]) => {
      const value = row[key as keyof Row];
      if (wanted && typeof wanted === 'object' && 'not' in wanted) return value !== wanted.not;
      return value === wanted;
    })
  );
}

const portalIds = async (who = session) =>
  (await portalGrowthReportsService.list(who)).map((report) => report.id);
const reportDue = async () => (await portalGrowthService.overview(session)).hero.kpis.reportDue;

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  mocks.reports.findMany.mockImplementation(async ({ where }) => find(where));
  mocks.reports.findFirst.mockImplementation(async ({ where }) => find(where)[0] ?? null);
  mocks.reports.updateMany.mockImplementation(async ({ where, data }) => {
    const hits = find(where);
    hits.forEach((row) => Object.assign(row, data));
    return { count: hits.length };
  });
  mocks.reports.create.mockImplementation(async ({ data }) => addReport({ ...data, id: 'new' }));
});

describe('growth reports in the client portal', () => {
  it('a freshly generated report waits and the client cannot see it', async () => {
    const gc = {
      scope: { organizationId: ORG, customerIds: [CLIENT] },
      ...session,
      customerName: 'A',
    };
    await generateGrowthReport(gc);
    expect(mocks.reports.create.mock.calls[0][0].data).not.toHaveProperty('sentAt');
    await expect(growthReportsService.list(ORG, CLIENT)).resolves.toMatchObject([
      { id: 'new', sentAt: null },
    ]);
    expect(await portalIds()).toEqual([]);
  });

  it('is hidden everywhere before sending and visible after', async () => {
    const row = addReport();
    expect(await portalIds()).toEqual([]);
    await expect(
      portalGrowthReportsService.getGrowthSummary(session, row.id)
    ).rejects.toMatchObject({ status: 404 });
    expect(await reportDue()).toBe(true);

    await growthReportsService.send(ORG, CLIENT, row.id, 'user-1');
    expect(row).toMatchObject({ sentAt: expect.any(Date), sentById: 'user-1' });
    expect(await portalIds()).toEqual([row.id]);
    await expect(
      portalGrowthReportsService.getGrowthSummary(session, row.id)
    ).resolves.toMatchObject({ id: row.id, summary: 'Internal until sent' });
    expect(await reportDue()).toBe(false);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('sends once and keeps the first sender', async () => {
    const row = addReport();
    const results = await Promise.allSettled([
      growthReportsService.send(ORG, CLIENT, row.id, 'user-1'),
      growthReportsService.send(ORG, CLIENT, row.id, 'user-2'),
    ]);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: { status: 409 } });
    expect(row.sentById).toBe('user-1');
  });

  it.each([
    ['organization', 'org-b', CLIENT],
    ['client', ORG, 'client-b'],
  ])('cannot be sent from, or seen by, another %s', async (_label, organizationId, customerId) => {
    const row = addReport();
    await expect(
      growthReportsService.send(organizationId, customerId, row.id, 'user-1')
    ).rejects.toMatchObject({ status: 404 });
    expect(row.sentAt).toBeNull();

    await growthReportsService.send(ORG, CLIENT, row.id, 'user-1');
    const other = { organizationId, customerId };
    expect(await portalIds(other)).toEqual([]);
    await expect(portalGrowthReportsService.getGrowthSummary(other, row.id)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('reports from before this change stay visible', async () => {
    const sql = readFileSync(
      new URL(
        '../../../../../prisma/migrations/20261226240000_growth_report_send/migration.sql',
        import.meta.url
      ),
      'utf8'
    );
    // No other condition: every report present when it runs was visible to its client.
    expect(sql).toMatch(
      /UPDATE `social_growth_reports`\s+SET `sentAt` = `createdAt`\s+WHERE `sentAt` IS NULL;/
    );
    const createdAt = new Date();
    const row = addReport({ createdAt, sentAt: createdAt });
    expect(await portalIds()).toEqual([row.id]);
    expect(await reportDue()).toBe(false);
  });
});
