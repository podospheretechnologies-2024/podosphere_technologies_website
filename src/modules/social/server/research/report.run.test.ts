import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(async (): Promise<unknown[]> => []),
    findFirst: vi.fn(async (): Promise<unknown> => null),
    findUnique: vi.fn(async (): Promise<unknown> => null),
    count: vi.fn(async () => 0),
    updateMany: vi.fn(async () => ({ count: 1 })),
    groupBy: vi.fn(async (): Promise<unknown[]> => []),
  });
  return {
    prisma: {
      organization: model(),
      socialCustomer: model(),
      socialIntegration: model(),
      socialExternalPost: model(),
      socialCompetitor: model(),
      socialCompetitorSite: model(),
      socialResearchSource: model(),
      socialReelStudy: model(),
      socialShopifyStore: model(),
      socialAiTeamJob: model(),
    },
  };
});
vi.mock('../ai/brand-kit.service', () => ({ brandKitService: { get: vi.fn(async () => ({})) } }));
vi.mock('../ai/campaign-theme.service', () => ({ brandKitText: vi.fn(async () => '') }));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: { isTextConfigured: vi.fn() } }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../trends/trend.service', () => ({
  loadPlannedTopics: vi.fn(async () => []),
  trendService: { list: vi.fn(async () => ({ items: [] })) },
}));
vi.mock('../ai-team/research.site', () => ({ readSite: vi.fn() }));
vi.mock('../ai-team/team.queue', () => ({ enqueueTeamJobs: vi.fn() }));
vi.mock('../ai-team/team.service', () => ({
  loadTeamClient: vi.fn(async () => ({
    organizationId: 'o1',
    customerId: 'c1',
    name: 'Silkhouse',
  })),
}));
vi.mock('../analytics/competitor.service', () => ({ competitorHandle: (name: string) => name }));
vi.mock('./compare.service', () => ({ loadCompare: vi.fn() }));
vi.mock('./source.service', () => ({ loadSourceTexts: vi.fn(async () => []) }));
vi.mock('./news', () => ({ searchNews: vi.fn(async () => []) }));

import type { SocialAiTeamJob } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { loadOwnPosts, loadOwnWebsite, loadReelNotes } from './report.load';
import { prepareReport, reportResult } from './report.run';
import { reportService } from './report.service';
import { loadCompare } from './compare.service';
import { loadSourceTexts } from './source.service';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const tenant = { organizationId: 'o1', customerId: 'c1' };
const scope = { organizationId: 'o1', customerIds: ['c1'] };
const job = {
  id: 'j1',
  ...tenant,
  kind: 'REPORT',
  request: { topics: [], wish: null },
} as unknown as SocialAiTeamJob;
const note = {
  id: 's1',
  title: 'Notes',
  kind: 'NOTE' as const,
  url: null,
  text: 'We weave silk sarees in our own workshop.',
  isCut: false,
};

beforeEach(() => {
  vi.mocked(loadCompare).mockRejectedValue(new Error('Instagram is down'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('report.load', () => {
  it('ranks our posts of 90 days, with links, from channels of this client only', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([{ id: 'ig', name: 'Silkhouse' }]);
    db.socialExternalPost.findMany.mockResolvedValueOnce(
      Array.from({ length: 8 }, (_, index) => ({
        integrationId: 'ig',
        type: 'carousel_album',
        caption: `Post ${index}`,
        permalink: `https://insta.example/p/${index}`,
        likes: index * 10,
        comments: 1,
        shares: null,
        saves: 0,
        reach: 1000,
        publishedAt: new Date('2026-12-14T12:30:00Z'),
      }))
    );
    const posts = await loadOwnPosts(tenant, 'Asia/Kolkata');
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toMatchObject(tenant);
    expect(posts[0]).toEqual({
      rank: 'best',
      kind: 'carousel',
      channel: 'Silkhouse',
      when: 'Mon 18:00',
      numbers: 'engagement 7.1%, likes 70, comments 1, saves 0, reach 1000',
      caption: 'Post 7',
      url: 'https://insta.example/p/7',
    });
    expect(posts.at(-1)?.rank).toBe('least');
  });

  it('takes finished breakdowns of reels that are still there', async () => {
    const study = { title: 'Drape', handle: '@x', link: null };
    db.socialReelStudy.findMany.mockResolvedValueOnce([
      { ...study, id: 'a', origin: 'COMPETITOR' },
      { ...study, id: 'b', origin: 'OWN' },
    ]);
    // Taken apart twice; the second one counts, also while a third one runs.
    db.socialAiTeamJob.findMany.mockResolvedValueOnce([
      { subject: 'reel:b', output: { summary: 'Older' } },
      { subject: 'reel:b', output: { summary: 'One take' } },
    ]);
    const notes = await loadReelNotes(tenant);
    expect(notes).toEqual([{ ...study, isOurs: true, breakdown: { summary: 'One take' } }]);
    expect(db.socialAiTeamJob.findMany.mock.calls.at(-1)?.[0].where).toMatchObject({
      ...tenant,
      kind: 'REEL',
      subject: { in: ['reel:a', 'reel:b'] },
    });
    const [query] = db.socialAiTeamJob.findMany.mock.calls.at(-1)!;
    expect(query.where).not.toHaveProperty('activeKey');
    expect(query.orderBy).toEqual({ createdAt: 'asc' });
  });

  it('uses the website given to the researcher before that of the shop', async () => {
    db.socialShopifyStore.findFirst.mockResolvedValue({ primaryUrl: 'https://shop.example' });
    expect(await loadOwnWebsite(tenant)).toBe('https://shop.example');
    db.socialAiTeamJob.findMany.mockResolvedValueOnce([
      { request: { website: null } },
      { request: { website: 'https://silkhouse.example' } },
    ]);
    expect(await loadOwnWebsite(tenant)).toBe('https://silkhouse.example');
    db.socialShopifyStore.findFirst.mockResolvedValue(null);
  });
});

describe('the report job', () => {
  it('goes on when one source fails, and does not lend the kit of the agency', async () => {
    vi.mocked(loadSourceTexts).mockResolvedValueOnce([note]);
    const prepared = await prepareReport(job);
    expect(prepared.input).toContain('<client_data id="C1"');
    expect(prepared.brandKit).toBe('omit');
    const answer = {
      summary: 'The client weaves silk.',
      findings: [
        { area: 'ours', what: 'They weave it.', soWhat: 'Show it.', seen: 'yes', sources: ['C1'] },
      ],
      ideas: [],
      mix: [],
    };
    const report = await reportResult(job, answer, prepared.extra);
    expect(report.findings).toHaveLength(1);
    expect(report.numbers).toEqual({ days: 90, accounts: [] });
    await expect(reportResult(job, answer, undefined)).rejects.toMatchObject({ status: 422 });
    await expect(
      reportResult(job, { ...answer, findings: [] }, prepared.extra)
    ).rejects.toMatchObject({ status: 422 });
  });

  it('stops when nothing could be read', async () => {
    await expect(prepareReport(job)).rejects.toMatchObject({ status: 400 });
  });
});

describe('reportService', () => {
  it('starts nothing without something to read', async () => {
    await expect(reportService.start(scope, { topics: [] }, 'u1')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('ticks only ideas of the report on screen', async () => {
    const updatedAt = new Date();
    db.socialAiTeamJob.findFirst.mockResolvedValue({
      id: 'j1',
      updatedAt,
      output: {
        ideas: [
          { id: 'a', kept: true },
          { id: 'b', kept: false },
        ],
      },
    });
    await reportService.keepIdeas(scope, ['b']);
    expect(db.socialAiTeamJob.updateMany).toHaveBeenCalledWith({
      where: { id: 'j1', ...tenant, updatedAt },
      data: {
        output: {
          ideas: [
            { id: 'a', kept: false },
            { id: 'b', kept: true },
          ],
        },
      },
    });
    await expect(reportService.keepIdeas(scope, ['old'])).rejects.toMatchObject({ status: 409 });
  });
});
