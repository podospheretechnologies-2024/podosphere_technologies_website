import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Where = { id: string; organizationId: string; status?: { notIn: string[] } };
const row = {
  id: 'req-1',
  organizationId: 'org-a',
  customerId: 'client-a',
  type: 'post',
  title: 'Need a reel',
  detail: null as string | null,
  status: 'open',
  reply: null as string | null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  customer: { opsPortalClientId: '7' },
  approver: { name: 'Approver', email: 'approver@example.com' },
};

/** One stored row that honours the `where` the way the database does. */
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialPortalRequest: {
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<typeof row> }) => {
        const match =
          where.id === row.id &&
          where.organizationId === row.organizationId &&
          !where.status?.notIn.includes(row.status);
        if (match) Object.assign(row, data);
        return { count: match ? 1 : 0 };
      }),
      findFirst: vi.fn(async ({ where }: { where: Where }) =>
        where.id === row.id && where.organizationId === row.organizationId ? row : null
      ),
    },
  },
}));

import { portalRequestsSyncService } from './portal-requests-sync.service';

describe('request status set by the operations portal', () => {
  beforeEach(() => Object.assign(row, { status: 'open', reply: null }));

  it.each([
    ['open', 'in_progress', 'in_progress'],
    ['in_progress', 'in_progress', 'in_progress'],
    ['done', 'in_progress', 'done'],
    ['declined', 'in_progress', 'declined'],
    ['open', 'done', 'done'],
    ['in_progress', 'done', 'done'],
    ['done', 'done', 'done'],
    ['declined', 'done', 'declined'],
  ] as const)('%s, then %s from the portal, is %s', async (current, sent, result) => {
    row.status = current;
    const answer = await portalRequestsSyncService.update('org-a', 'req-1', { status: sent });
    expect(answer.status).toBe(result);
    expect(row.status).toBe(result);
  });

  it('leaves the reply alone when the status is kept', async () => {
    Object.assign(row, { status: 'declined', reply: 'Not this month' });
    await portalRequestsSyncService.update('org-a', 'req-1', {
      status: 'in_progress',
      reply: 'On it',
    });
    expect(row.reply).toBe('Not this month');
  });

  it('404s a request of another organization', async () => {
    await expect(
      portalRequestsSyncService.update('org-b', 'req-1', { status: 'in_progress' })
    ).rejects.toMatchObject({ status: 404 });
    expect(row.status).toBe('open');
  });
});
