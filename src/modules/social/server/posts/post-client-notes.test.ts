import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('./recurrence.service', () => ({ recurrenceService: { getForGroup: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const socialPost = {
    findMany: vi.fn(),
    count: vi.fn().mockResolvedValue(2),
    groupBy: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn(),
    create: vi.fn(async () => ({ id: 'new' })),
  };
  const socialIntegration = {
    findMany: vi.fn().mockResolvedValue([
      { id: 'ig-a', customerId: 'client-a' },
      { id: 'fb-a', customerId: 'client-a' },
      { id: 'ig-b', customerId: 'client-b' },
    ]),
  };
  const prisma = {
    socialPost,
    socialIntegration,
    $transaction: vi.fn(async (work: unknown) =>
      typeof work === 'function' ? work(prisma) : Promise.all(work as Promise<unknown>[])
    ),
  };
  return { prisma };
});

import { prisma } from '@/shared/lib/prisma';
import { postRepository } from './post.repository';
import { postService } from './post.service';

const posts = prisma.socialPost as unknown as Record<string, ReturnType<typeof vi.fn>>;
const note = { at: '2026-12-26T10:00:00.000Z', text: 'Swap the photo', approverId: 'apr-a' };

function row(id: string, customerId: string, settings: object = {}) {
  return {
    id,
    group: 'group-1',
    customerId,
    integrationId: id,
    state: 'DRAFT',
    approvalStep: 'CLIENT',
    publishDate: new Date('2026-12-30T05:30:00Z'),
    content: 'Post',
    description: null,
    media: [],
    settings,
    tags: [],
    integration: { id, name: id, picture: null, providerIdentifier: 'instagram' },
  };
}

describe('client notes on posts', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows a note on every channel of the post, but never on the post of another client', async () => {
    const rows = [
      row('ig-a', 'client-a', { clientNotes: [note] }),
      row('fb-a', 'client-a'),
      row('ig-b', 'client-b'),
    ];
    posts.findMany!.mockResolvedValue(rows);
    const page = await postService.list(
      { organizationId: 'org-a', customerIds: 'all' },
      { page: 1, state: 'draft' }
    );
    const shown = { at: note.at, text: note.text };
    expect(page.results.map((post) => post.clientNotes)).toEqual([[shown], [shown], []]);
    expect(posts.findMany!.mock.calls[1]![0]).toMatchObject({
      where: { organizationId: 'org-a', group: { in: ['group-1'] } },
    });
  });

  it('keeps notes when the post is edited, on one post of the same client', async () => {
    const thread = (integrationId: string) => ({
      integrationId,
      firstComment: null,
      values: [
        { content: 'Post', media: [], delay: 0 },
        { content: 'Comment', media: [], delay: 0 },
      ],
    });
    await postRepository.replaceGroup({
      organizationId: 'org-a',
      group: 'group-1',
      state: 'DRAFT',
      publishDate: new Date(),
      tagIds: [],
      creationMethod: 'WEB',
      clientNotes: new Map([['client-a', [note]]]),
      threads: [thread('ig-b'), thread('ig-a'), thread('fb-a')],
    });
    const created = posts.create!.mock.calls.map(
      ([args]) => (args as { data: { integrationId: string; settings?: unknown } }).data
    );
    expect(created).toHaveLength(6);
    expect(created.filter((data) => data.settings)).toMatchObject([
      { integrationId: 'ig-a', parentPostId: null, settings: { clientNotes: [note] } },
    ]);
  });
});

describe('rows of a post that keeps its plan', () => {
  it('keep their age and their order in the thread', async () => {
    vi.clearAllMocks();
    const old = [new Date('2026-12-26T09:00:00.000Z'), new Date('2026-12-26T09:00:00.005Z')];
    const value = { content: 'Post', media: [], delay: 0 };
    const data = {
      organizationId: 'org-a',
      group: 'group-1',
      state: 'QUEUE' as const,
      publishDate: new Date('2026-12-30T05:30:00Z'),
      tagIds: [],
      creationMethod: 'WEB' as const,
      threads: [{ integrationId: 'ig-a', firstComment: null, values: [value, value] }],
    };
    const ages = () => posts.create!.mock.calls.map(([call]) => call.data.createdAt);
    await postRepository.replaceGroup({ ...data, createdAt: old });
    expect(ages()).toEqual(old);
    posts.create!.mockClear();
    await postRepository.replaceGroup(data);
    expect(ages()).toEqual([undefined, undefined]);
  });
});
