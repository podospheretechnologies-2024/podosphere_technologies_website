import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    $transaction: vi.fn(async () => [0, []]),
    socialPost: { count: vi.fn(), findMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { listPostsQuerySchema } from './post.schema';
import { postRepository } from './post.repository';

it.each([
  ['with_client', 'CLIENT'],
  ['change_asked', 'REJECTED'],
] as const)('the "%s" list also has posts whose date has passed', async (filter, approvalStep) => {
  vi.clearAllMocks();
  const { state } = listPostsQuerySchema.parse({ state: filter });
  await postRepository.list({ organizationId: 'org-a', customerIds: ['client-a'] }, 1, state);
  const where = vi.mocked(prisma.socialPost.findMany).mock.calls[0]?.[0]?.where;
  expect(where).toEqual({
    organizationId: 'org-a',
    deletedAt: null,
    parentPostId: null,
    integration: { deletedAt: null, customerId: { in: ['client-a'] } },
    state: 'DRAFT',
    approvalStep,
  });
});

it('the list can show one tag of one channel, inside the scope', async () => {
  vi.clearAllMocks();
  const { state, tag, channel } = listPostsQuerySchema.parse({ tag: 'wedding', channel: 'ig' });
  await postRepository.list({ organizationId: 'org-a', customerIds: ['client-a'] }, 1, state, {
    integrationId: channel,
    tagId: tag,
  });
  const where = vi.mocked(prisma.socialPost.findMany).mock.calls[0]?.[0]?.where;
  expect(where).toMatchObject({
    organizationId: 'org-a',
    integrationId: 'ig',
    integration: { customerId: { in: ['client-a'] } },
    tags: { some: { tagId: 'wedding', tag: { deletedAt: null } } },
  });
});
