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
import { getSettings } from './growth.service';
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
