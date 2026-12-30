import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/client-scope', () => ({ singleAssignedCustomerId: vi.fn() }));
vi.mock('../ai/claude.client', () => ({ askAI: vi.fn() }));
vi.mock('./tasks.service', () => ({ TASK_AREAS: ['ads'], tasksService: { ensureGenerated: vi.fn() } }));
vi.mock('./records.service', () => ({
  adPlanService: { createMany: vi.fn() },
  blogsService: { createIdeas: vi.fn() },
  insightsService: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('./growth.service', () => ({
  getSettings: vi.fn().mockResolvedValue({ reportEveryDays: 15, blogsPerMonth: 5, targetRoas: 10 }),
  overview: vi.fn().mockResolvedValue({ store: {}, totals: {}, campaigns: [], range: {} }),
}));
const { flags } = vi.hoisted(() => ({ flags: { portalTabs: {} as { adSpendVisible?: boolean } } }));
vi.mock('../portal/portal-tabs.service', () => ({ portalTabsService: { getClientFlags: async () => flags } }));
vi.mock('../ads/ad-advice.service', () => ({ adAdviceContext: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => {
  const model = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: 'x' }),
    createMany: vi.fn(),
    deleteMany: vi.fn(),
  };
  return { prisma: new Proxy({}, { get: (_t, key) => (key === '$transaction' ? vi.fn() : model) }) };
});

import { prisma } from '@/shared/lib/prisma';
import { getSettings, overview } from './growth.service';
import { insightsService } from './records.service';
import { adAdviceContext } from '../ads/ad-advice.service';
import { askAI } from '../ai/claude.client';
import { generateAdPlan, generateBlogIdeas, generateGrowthReport, generateInsights } from './growth-ai.service';

type Mock = ReturnType<typeof vi.fn>;
const ask = askAI as unknown as Mock;
const advice = adAdviceContext as unknown as Mock;
const GC = { scope: { organizationId: 'org', customerIds: ['c'] }, organizationId: 'org', customerId: 'c', customerName: 'C' };
const sent = () => ask.mock.calls[0]![0].input as string;

describe('ad advice in the AI context', () => {
  beforeEach(() => {
    ask.mockReset().mockResolvedValue({ insights: [], tasks: [], ads: [], ideas: [], poa: [], targets: [], summary: '' });
    advice.mockReset().mockResolvedValue({ note: 'do not contradict', accounts: [] });
  });

  it('reaches the agency findings when on, and is absent when off', async () => {
    await generateInsights(GC);
    expect(sent()).toContain('ad_advice');
    ask.mockClear();
    advice.mockResolvedValue(null);
    await generateInsights(GC);
    expect(sent()).not.toContain('ad_advice');
  });

  it.each([
    ['report', () => generateGrowthReport(GC)],
    ['ad plan', () => generateAdPlan(GC, null)],
    ['blog ideas', () => generateBlogIdeas(GC)],
  ])('stays out of the %s, which the client can read', async (_name, generate) => {
    await generate();
    expect(sent()).toContain('"client"');
    expect(sent()).not.toContain('ad_advice');
  });

  it('keeps desk tasks and insights that may repeat it out of the client report', async () => {
    vi.mocked(getSettings).mockResolvedValue({ reportEveryDays: 15, targetRoas: 10, adAdviceEnabled: true } as never);
    // One mock model stands in for every table, so the row carries the dates other tables need.
    const row = { title: 'Move budget', area: 'ads', status: 'todo', createdAt: new Date(), publishedAt: new Date() };
    vi.mocked(prisma.socialTask.findMany).mockResolvedValue([row] as never);
    ask.mockRejectedValue(new Error('down'));
    await generateGrowthReport(GC);
    expect(JSON.parse(sent().split('CONTEXT:\n')[1]!).open_tasks).toEqual([]);
    expect(insightsService.list).not.toHaveBeenCalled();
  });
});

describe('a client who may not see ad spend', () => {
  const numbers = {
    store: { connected: true },
    range: { from: '2026-12-01', to: '2026-12-15' },
    totals: { sales: 90000, orders: 9, spend: 55740, metaSpend: 55740, metaLeads: 60, roas: 6.86, metaRoas: 4.21 },
    campaigns: [{ name: 'Wedding', spend: 31111, roas: 3.33, purchases: 5, revenue: 2000, ctr: null }],
  };

  beforeEach(() => {
    flags.portalTabs = {};
    vi.mocked(overview).mockResolvedValue(numbers as never);
    vi.mocked(getSettings).mockResolvedValue({ reportEveryDays: 15, targetRoas: 10, dailyBudget: 777, budgetCap: 888 } as never);
    ask.mockReset().mockResolvedValue({ insights: [], poa: [], targets: [], summary: 'Good weeks' });
  });

  it('gets a report written without it, and the team keeps the numbers', async () => {
    flags.portalTabs = { adSpendVisible: false };
    await generateGrowthReport(GC);
    expect(sent()).toContain('90000');
    expect(sent()).not.toMatch(/55740|31111|6\.86|4\.21|3\.33|777|888|929/);
    expect(ask.mock.calls[0]![0].task).toContain('must not learn what the ads cost');
    const create = prisma.socialGrowthReport.create as unknown as Mock;
    expect(create.mock.lastCall![0].data.kpis).toMatchObject({ spend: 55740, roas: 6.86 });
  });

  it('tells the AI when the spend is without Google Ads, but not this client', async () => {
    vi.mocked(overview).mockResolvedValue({ ...numbers, googleError: 'Google Ads: x' } as never);
    await generateGrowthReport(GC);
    const [kpis, rest] = sent().split('WORK_DONE');
    expect(kpis).toContain('Google Ads numbers are missing');
    expect(rest).toContain('Google Ads numbers are missing');
    expect(sent()).not.toContain('Google Ads: x');

    ask.mockClear();
    flags.portalTabs = { adSpendVisible: false };
    await generateGrowthReport(GC);
    expect(sent()).not.toContain('numbers are missing');
  });

  it('is only that client: others still read about the target', async () => {
    await generateGrowthReport(GC);
    expect(sent()).toContain('55740');
    expect(ask.mock.calls[0]![0].task).toContain('ROAS target');
  });
});
