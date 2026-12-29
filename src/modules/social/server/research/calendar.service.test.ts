import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  job: null as null | { id: string; createdAt: Date; updatedAt: Date; output: unknown },
  /** Runs before the next write, like a second person who is faster. */
  meanwhile: null as null | (() => void),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../ai-team/team.service', () => ({
  loadTeamClient: vi.fn(async () => ({
    organizationId: 'o1',
    customerId: 'c1',
    name: 'Silkhouse',
    timeZone: 'Asia/Kolkata',
    scope: { organizationId: 'o1', customerIds: ['c1'] },
  })),
}));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: { isTextConfigured: vi.fn() } }));
vi.mock('../analytics/analytics.service', () => ({ analyticsService: { bestTimes: vi.fn() } }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../posts/post.service', () => ({ postService: { create: vi.fn() } }));
vi.mock('./calendar.run', () => ({
  NO_FREE_DAY: 'No free day',
  loadTakenDays: vi.fn(),
  loadThemes: vi.fn(),
  loadWindows: vi.fn(),
  tomorrowIn: () => '2026-12-30',
}));
vi.mock('./report.load', () => ({
  OWN_POSTS_LABEL: 'Our own posts',
  countOwnPosts: vi.fn(),
  countReels: vi.fn(),
}));
vi.mock('../ai-team/team.queue', () => ({ enqueueTeamJobs: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findMany: vi.fn() },
    socialPost: {
      findMany: vi.fn(async (): Promise<unknown[]> => []),
      updateMany: vi.fn(),
      count: vi.fn(async () => 0),
    },
    socialAiTeamJob: {
      findFirst: vi.fn(async () => (store.job ? structuredClone(store.job) : null)),
      updateMany: vi.fn(async ({ where, data }) => {
        const first = store.meanwhile;
        store.meanwhile = null;
        first?.();
        if (!store.job || where.updatedAt.getTime() !== store.job.updatedAt.getTime()) {
          return { count: 0 };
        }
        store.job = { ...store.job, ...structuredClone(data) };
        return { count: 1 };
      }),
    },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { CalendarPlan, PlanPost } from '../../types/research';
import { analyticsService } from '../analytics/analytics.service';
import { postService } from '../posts/post.service';
import { loadWindows } from './calendar.run';
import { calendarService } from './calendar.service';

const scope = { organizationId: 'o1', customerIds: ['c1'] };
const create = vi.mocked(postService.create);
const channels = vi.mocked(prisma.socialIntegration.findMany);
const planPost = (id: string, over: Partial<PlanPost> = {}): PlanPost => ({
  id,
  day: '2027-01-04',
  format: 'reel',
  title: `Post ${id}`,
  hook: 'Look at this fold',
  caption: `Caption ${id}`,
  hashtags: ['#silk'],
  brief: 'Film the hands.',
  why: '',
  sources: [],
  draftGroup: null,
  ...over,
});
const put = (posts: PlanPost[]) => {
  store.job = {
    id: 'j1',
    createdAt: new Date('2026-12-29T05:00:00Z'),
    updatedAt: new Date('2026-12-29T05:05:00Z'),
    output: { posts, leftOut: 0 } satisfies CalendarPlan,
  };
};
const planned = () => (store.job?.output as CalendarPlan).posts;

beforeEach(() => {
  vi.clearAllMocks();
  store.meanwhile = null;
  put([planPost('a'), planPost('b', { day: '2027-01-05' })]);
  channels.mockResolvedValue([{ id: 'ig' }] as never);
  vi.mocked(analyticsService.bestTimes).mockResolvedValue({
    suggested: [{ weekday: 1, hour: 18 }],
  } as never);
  let count = 0;
  create.mockImplementation(async () => ({ group: `g${++count}`, approvalStep: null }));
});

const save = (ids: string[]) => calendarService.makeDrafts(scope, { ids, integrationIds: ['ig'] });

describe('makeDrafts', () => {
  it('saves drafts for the team at the best hour, and marks them', async () => {
    expect(await save(['a'])).toEqual({ made: 1, skipped: [] });
    const [, body, method] = create.mock.calls[0];
    expect(method).toBe('AI');
    expect(body).toMatchObject({
      type: 'draft',
      // Monday 18:00 in India
      date: '2027-01-04T12:30:00.000Z',
      posts: [{ integrationId: 'ig', values: [{ content: 'Caption a\n\n#silk', mediaIds: [] }] }],
    });
    expect(prisma.socialPost.updateMany).toHaveBeenCalledWith({
      where: { organizationId: 'o1', customerId: 'c1', group: 'g1', deletedAt: null },
      data: {
        approvalStep: 'INTERNAL',
        description: 'Reel. Opens with: Look at this fold\nFilm the hands.',
      },
    });
    expect(planned()).toEqual([
      planPost('a', { draftGroup: 'g1' }),
      planPost('b', { day: '2027-01-05' }),
    ]);
  });

  it('makes one draft when two people press at the same time', async () => {
    const results = await Promise.allSettled([save(['a']), save(['a'])]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(save(['a'])).rejects.toThrow('in the calendar already');
  });

  it('keeps a change that somebody else made meanwhile', async () => {
    store.meanwhile = () => {
      put([planPost('a'), planPost('b', { day: '2027-01-05', caption: 'New words' })]);
      store.job!.updatedAt = new Date('2026-12-29T05:06:00Z');
    };
    await save(['a']);
    expect(planned().map((post) => [post.caption, post.draftGroup])).toEqual([
      ['Caption a', 'g1'],
      ['New words', null],
    ]);
  });

  it('gives a post free again when it could not be saved, and goes on with the next', async () => {
    create.mockRejectedValueOnce(new HttpError(400, 'The channel is off'));
    expect(await save(['a', 'b'])).toEqual({ made: 1, skipped: ['Post a: The channel is off'] });
    expect(planned().map((post) => post.draftGroup)).toEqual([null, 'g1']);
    expect(planned()[0]).not.toHaveProperty('savingSince');
    expect(await save(['a'])).toMatchObject({ made: 1 });
  });

  it('puts a gap that a person left on hold, and leaves out a day that is over', async () => {
    put([planPost('a', { caption: 'Only [PRICE]' }), planPost('b', { day: '2026-12-29' })]);
    const { made, skipped } = await save(['a', 'b']);
    expect(made).toBe(1);
    expect(skipped[0]).toContain('its day is over');
    expect(create.mock.calls[0][1].posts[0].values[0].content).toMatch(/^\[HOLD: fill in price\]/);
  });

  it('refuses channels of another client and posts of an older plan', async () => {
    channels.mockResolvedValueOnce([]);
    await expect(save(['a'])).rejects.toMatchObject({ status: 400 });
    expect(channels.mock.calls[0][0]?.where).toMatchObject({
      organizationId: 'o1',
      customerId: 'c1',
    });
    await expect(save(['old'])).rejects.toMatchObject({ status: 409 });
    expect(create).not.toHaveBeenCalled();
  });

  it('gives two posts on one day different times', async () => {
    put([planPost('a'), planPost('b')]);
    await save(['a', 'b']);
    const dates = create.mock.calls.map(([, body]) => body.date);
    expect(new Set(dates).size).toBe(2);
  });

  it('finds a free minute when every full hour of the day is taken', async () => {
    const start = Date.parse('2027-01-03T18:30:00.000Z'); // Midnight in India
    vi.mocked(prisma.socialPost.findMany).mockResolvedValueOnce(
      Array.from({ length: 24 }, (_, hour) => ({
        publishDate: new Date(start + hour * 3_600_000),
      })) as never
    );
    expect(await save(['a'])).toMatchObject({ made: 1 });
    // 18:01 in India
    expect(create.mock.calls[0][1].date).toBe('2027-01-04T12:31:00.000Z');
  });

  it('finishes the draft of a press that stopped halfway, and makes no second one', async () => {
    const lost = { savingSince: '2026-12-29T05:00:00Z', savingGroup: 'lost' };
    vi.useFakeTimers({ now: new Date('2026-12-29T06:00:00Z'), toFake: ['Date'] });
    put([{ ...planPost('a'), ...lost }]);
    vi.mocked(prisma.socialPost.count).mockResolvedValueOnce(1);
    expect(await save(['a'])).toEqual({ made: 1, skipped: [] });
    vi.useRealTimers();
    expect(create).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.socialPost.updateMany).mock.calls[0][0]).toMatchObject({
      where: { group: 'lost', state: 'DRAFT', approvalStep: null },
      data: { approvalStep: 'INTERNAL' },
    });
    expect(planned()).toEqual([planPost('a', { draftGroup: 'lost' })]);
  });

  it('writes the group down before the draft is made, and keeps it when that fails', async () => {
    let written: unknown;
    create.mockImplementationOnce(async (...args) => {
      written = planned()[0];
      expect(args[3]).toBe((written as { savingGroup: string }).savingGroup);
      throw new Error('gone');
    });
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await save(['a']);
    expect(written).toMatchObject({ savingGroup: expect.any(String) });
    // Saved after all: words that were changed now would be lost.
    vi.mocked(prisma.socialPost.count).mockResolvedValueOnce(1);
    await expect(
      calendarService.edit(scope, { id: 'a', day: '2027-01-08', caption: 'Mine', brief: '' })
    ).rejects.toThrow('a draft already');
  });
});

describe('edit and start', () => {
  it('changes a post that is no draft yet', async () => {
    const change = { id: 'a', day: '2027-01-08', caption: 'Mine', brief: '' };
    await calendarService.edit(scope, change);
    expect(planned().map((post) => [post.id, post.day])).toEqual([
      ['b', '2027-01-05'],
      ['a', '2027-01-08'],
    ]);
    put([planPost('a', { draftGroup: 'g9' })]);
    await expect(calendarService.edit(scope, change)).rejects.toMatchObject({ status: 409 });
    await expect(
      calendarService.edit(scope, { ...change, day: '2026-12-29' })
    ).rejects.toMatchObject({ status: 400 });
  });

  it('does not write over what somebody else changed meanwhile', async () => {
    const change = { id: 'a', day: '2027-01-08', caption: 'Mine', brief: '' };
    const was = { day: '2027-01-04', caption: 'Caption a', brief: 'Film the hands.' };
    await expect(
      calendarService.edit(scope, { ...change, was: { ...was, caption: 'Older words' } })
    ).rejects.toMatchObject({
      status: 409,
      message: 'Someone changed this post in the meantime. Look at it again.',
    });
    await calendarService.edit(scope, { ...change, was });
    expect(planned().find((post) => post.id === 'a')?.caption).toBe('Mine');
  });

  it('starts nothing for a day that is over or when no day is free', async () => {
    const body = { from: '2026-12-29', weeks: 1 as number, perWeek: 3 as number };
    await expect(calendarService.start(scope, body, 'u1')).rejects.toMatchObject({ status: 400 });
    vi.mocked(loadWindows).mockResolvedValue([{ from: '', to: '', free: [], posts: 0 }]);
    await expect(
      calendarService.start(scope, { ...body, from: '2026-12-30' }, 'u1')
    ).rejects.toMatchObject({ status: 409 });
  });
});
