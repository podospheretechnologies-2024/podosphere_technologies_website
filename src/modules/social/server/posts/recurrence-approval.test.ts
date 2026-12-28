import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('./post.repository', () => ({ postRepository: { findGroup: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const prisma = {
    socialRecurrence: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    socialPost: { count: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    socialCustomer: { findMany: vi.fn() },
    $transaction: vi.fn((work: (tx: unknown) => unknown) => work(prisma)),
  };
  return { prisma };
});

import { prisma } from '@/shared/lib/prisma';
import { publishQueue } from '../publishing/publish.queue';
import { postRepository } from './post.repository';
import { recurrenceService } from './recurrence.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const DAY_MS = 86_400_000;
const series = {
  id: 'rec-1',
  organizationId: 'org-a',
  group: 'group-1',
  rule: 'WEEKLY',
  until: null,
  maxRuns: null,
  runCount: 0,
  evergreen: false,
  active: true,
};
const published = {
  id: 'post-1',
  organizationId: 'org-a',
  customerId: 'client-a',
  integrationId: 'li',
  parentPostId: null,
  state: 'PUBLISHED',
  approvalStep: 'APPROVED',
  publishDate: new Date(Date.now() - 1000),
  content: 'Every week',
  settings: {},
  media: [],
  tags: [],
};

type Created = { state: string; approvalStep?: string; publishDate: Date; settings: object };
const created = () =>
  db.socialPost!.create!.mock.calls.map(([args]) => (args as { data: Created }).data);

function finished(fields: object = {}, approvers: object[] | null = [{ id: 'apr-a' }]) {
  const root = { ...published, ...fields };
  const comment = { ...root, id: 'post-2', parentPostId: 'post-1' };
  db.socialPost!.findMany!.mockResolvedValue([root, comment]);
  const rowsOf = async (_scope: unknown, group: string) =>
    group === 'group-1'
      ? [root, comment]
      : created().map((data, index) => ({
          ...data,
          id: `new-${index}`,
          parentPostId: index === 0 ? null : 'new-0',
        }));
  vi.mocked(postRepository.findGroup).mockImplementation(rowsOf as never);
  db.socialCustomer!.findMany!.mockResolvedValue(approvers ? [{ id: 'client-a', approvers }] : []);
}

beforeEach(() => {
  vi.clearAllMocks();
  db.socialRecurrence!.findUnique!.mockResolvedValue(series);
  db.socialRecurrence!.findFirst!.mockResolvedValue(series);
  db.socialRecurrence!.updateMany!.mockResolvedValue({ count: 1 });
  db.socialPost!.count!.mockResolvedValue(0);
  db.socialPost!.create!.mockResolvedValue({ id: 'new' });
});

const queuedJobs = () => vi.mocked(publishQueue.schedule).mock.calls.flatMap(([jobs]) => jobs);

describe('next run of a repeating post', () => {
  it('waits for the client when they approve posts', async () => {
    finished();
    await recurrenceService.afterGroupFinished('org-a', 'group-1');
    expect(created()).toMatchObject([
      { state: 'DRAFT', approvalStep: 'CLIENT' },
      { state: 'DRAFT', approvalStep: 'CLIENT' },
    ]);
    expect(queuedJobs()).toEqual([]);
  });

  it('waits for the agency when nobody at the client can log in', async () => {
    finished({}, []);
    await recurrenceService.afterGroupFinished('org-a', 'group-1');
    expect(created()[0]).toMatchObject({ state: 'DRAFT', approvalStep: 'INTERNAL' });
    expect(queuedJobs()).toEqual([]);
  });

  it('is queued as before when the client does not approve posts', async () => {
    finished({}, null);
    await recurrenceService.afterGroupFinished('org-a', 'group-1');
    expect(created()[0]).toMatchObject({ state: 'QUEUE' });
    expect(queuedJobs()).toHaveLength(1);
  });

  it('waits for the agency when the text has an open [HOLD]', async () => {
    for (const approvers of [null, [{ id: 'apr-a' }]]) {
      db.socialPost!.create!.mockClear();
      finished({ state: 'ERROR', content: '[HOLD: price] Every week' }, approvers);
      await recurrenceService.afterGroupFinished('org-a', 'group-1');
      expect(created()[0]).toMatchObject({ state: 'DRAFT', approvalStep: 'INTERNAL' });
      expect(queuedJobs()).toEqual([]);
    }
  });

  it('keeps the weekday of the series after a run that was approved late', async () => {
    const planned = new Date(Date.now() - 3 * DAY_MS);
    finished({ settings: { seriesDate: planned.toISOString() } });
    await recurrenceService.afterGroupFinished('org-a', 'group-1');
    expect(created()[0]!.publishDate.getTime()).toBe(planned.getTime() + 7 * DAY_MS);
    expect(created()[0]!.settings).toEqual({});
  });

  it('keeps the channel options', async () => {
    const options = { youtube: { title: 'Every week', privacy: 'unlisted' } };
    finished({ settings: { options, clientNotes: [{ at: 'x', text: 'y' }] } });
    await recurrenceService.afterGroupFinished('org-a', 'group-1');
    expect(created()[0]!.settings).toEqual({ options });
  });
});
