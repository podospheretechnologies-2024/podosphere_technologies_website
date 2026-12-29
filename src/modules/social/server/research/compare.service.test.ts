import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    socialIntegration: { findMany: vi.fn() },
    socialInsightDaily: { findFirst: vi.fn() },
    socialExternalPost: { aggregate: vi.fn(), findMany: vi.fn() },
    socialCompetitor: { findMany: vi.fn() },
    socialCompetitorSite: { findMany: vi.fn() },
  },
}));
vi.mock('../analytics/competitor.service', async (original) => ({
  ...(await original<object>()),
  competitorService: { canSync: vi.fn() },
}));
vi.mock('../ai-team/team.service', () => ({
  loadTeamClient: vi.fn(),
  teamService: { addCompetitor: vi.fn(), removeCompetitor: vi.fn() },
}));
vi.mock('../trends/trend-reels.service', () => ({
  trendReelsService: { addAccount: vi.fn(), removeAccount: vi.fn() },
}));

import { prisma } from '@/shared/lib/prisma';
import { loadTeamClient, teamService } from '../ai-team/team.service';
import { competitorService } from '../analytics/competitor.service';
import { trendReelsService } from '../trends/trend-reels.service';
import { compareListService } from './compare-list.service';
import { loadCompare } from './compare.service';

const db = prisma as unknown as Record<string, Record<string, Mock>>;
const TENANT = { organizationId: 'org-a', customerId: 'client-a' };
const SCOPE = { organizationId: 'org-a', customerIds: ['client-a'] };
const NOW = new Date('2026-12-20T06:00:00Z');
const YESTERDAY = new Date('2026-12-19T20:00:00Z');

const channel = { id: 'ch1', name: 'Our Tea', username: 'OurTea', refreshNeeded: false };
const media = (over = {}) => ({
  id: 'm1',
  caption: 'Morning tea',
  likeCount: 40,
  commentsCount: 2,
  mediaType: 'VIDEO',
  productType: 'REELS',
  permalink: 'https://www.instagram.com/reel/abc/',
  timestamp: '2026-12-10T06:00:00+0000',
  ...over,
});
const competitor = (over = {}) => ({
  id: 'k1',
  externalId: 'othertea',
  lastReadError: null,
  snapshots: [{ date: YESTERDAY, followers: 200, recentMedia: [media()] }],
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  db.socialIntegration.findMany.mockResolvedValue([channel]);
  db.socialInsightDaily.findFirst.mockResolvedValue({ value: '1000', fetchedAt: YESTERDAY });
  db.socialExternalPost.aggregate.mockResolvedValue({ _max: { metricsAt: null } });
  db.socialExternalPost.findMany.mockResolvedValue([]);
  db.socialCompetitor.findMany.mockResolvedValue([competitor()]);
  db.socialCompetitorSite.findMany.mockResolvedValue([]);
  vi.mocked(competitorService.canSync).mockResolvedValue(true);
});

describe('loadCompare', () => {
  it('puts our account first and asks only for this client', async () => {
    db.socialExternalPost.findMany.mockResolvedValueOnce([
      {
        type: 'carousel_album',
        caption: null,
        permalink: 'https://www.instagram.com/p/our/',
        likes: 10,
        comments: null,
        publishedAt: new Date('2026-12-01T06:00:00Z'),
      },
    ]);
    const { accounts, days } = await loadCompare(SCOPE, NOW);
    expect(days).toBe(90);
    expect(accounts.map(({ handle, isOurs }) => [handle, isOurs])).toEqual([
      ['@ourtea', true],
      ['@othertea', false],
    ]);
    expect(accounts[0].numbers).toMatchObject({ followers: 1000, usual: 10, usualRate: 1 });
    expect(accounts[1].numbers).toMatchObject({ followers: 200, usual: 42, usualRate: 21 });
    expect(accounts[1].top[0]).toMatchObject({ kind: 'reel', likes: 40, text: 'Morning tea' });
    for (const table of [db.socialIntegration, db.socialCompetitor, db.socialCompetitorSite]) {
      expect(table.findMany.mock.calls[0][0].where).toMatchObject(TENANT);
    }
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where.platform).toBe('instagram');
  });

  it('says in words why there are no numbers or why they are old', async () => {
    db.socialInsightDaily.findFirst.mockResolvedValue(null);
    db.socialCompetitor.findMany.mockResolvedValue([
      competitor({ snapshots: [] }),
      competitor({ snapshots: [], lastReadError: 'It may be a personal account.' }),
      competitor({
        snapshots: [
          {
            date: new Date('2026-12-01T00:00:00Z'),
            followers: 0,
            recentMedia: [media({ likesHidden: true, likeCount: 0, permalink: 'javascript:x' })],
          },
        ],
      }),
    ]);
    const [ours, fresh, personal, old] = (await loadCompare(TENANT, NOW)).accounts;
    expect(ours).toMatchObject({ numbers: null, readAt: null });
    expect(ours.problem).toMatch(/Not read yet/);
    expect(fresh.problem).toMatch(/once a day/);
    expect(personal.problem).toBe('It may be a personal account.');
    expect(old.problem).toMatch(/no new numbers/);
    expect(old.numbers).toMatchObject({ followers: null, usual: null });
    // A post from after the reading, and a link that is no web address.
    expect(old.top).toEqual([]);
  });

  it('needs one client', async () => {
    await expect(loadCompare({ organizationId: 'org-a', customerIds: 'all' })).rejects.toThrow(
      /one client/
    );
  });
});

describe('compareListService', () => {
  beforeEach(() => {
    vi.mocked(loadTeamClient).mockResolvedValue({ ...TENANT } as never);
    vi.mocked(trendReelsService.addAccount).mockResolvedValue({ note: null });
  });

  it('sends a name to the followed accounts and an address to the websites', async () => {
    await compareListService.add(SCOPE, '@Other.Tea');
    expect(trendReelsService.addAccount).toHaveBeenCalledWith(SCOPE, 'other.tea');
    await compareListService.add(SCOPE, 'othertea.example');
    expect(teamService.addCompetitor).toHaveBeenCalledWith(SCOPE, {
      url: 'https://othertea.example/',
    });
  });

  it('does not add the account of the client itself', async () => {
    await expect(compareListService.add(SCOPE, 'instagram.com/OurTea')).rejects.toThrow(/own acc/);
    expect(trendReelsService.addAccount).not.toHaveBeenCalled();
  });

  it('does nothing where the AI team is off', async () => {
    vi.mocked(loadTeamClient).mockRejectedValue(new Error('off'));
    await expect(compareListService.add(SCOPE, '@other')).rejects.toThrow('off');
    await expect(compareListService.remove(SCOPE, 'account', 'k1')).rejects.toThrow('off');
    expect(trendReelsService.removeAccount).not.toHaveBeenCalled();
  });
});
