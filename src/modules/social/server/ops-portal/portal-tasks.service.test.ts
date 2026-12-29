import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findMany: vi.fn() },
    socialTask: { findMany: vi.fn(), count: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { PORTAL_TASKS_LIMIT, portalTasksService } from './portal-tasks.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const task = (over: Record<string, unknown> = {}) => ({
  id: 'task-1',
  customerId: 'client-a',
  title: 'Approve post: Winter sale',
  detail: 'Budget: 500 a day',
  link: 'https://example.com',
  status: 'todo',
  priority: 'high',
  dueDate: new Date('2026-12-30T00:00:00Z'),
  assigneeId: 'user-1',
  ...over,
});

describe('unfinished tasks for the operations portal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.socialCustomer.findMany.mockResolvedValue([{ id: 'client-a', opsPortalClientId: '7' }]);
    db.socialTask.count.mockResolvedValue(1);
    db.socialTask.findMany.mockResolvedValueOnce([task()]).mockResolvedValueOnce([]);
    db.user.findMany.mockResolvedValue([
      { id: 'user-1', name: 'Asha', email: 'asha@example.com', deletedAt: null },
    ]);
  });

  it('gives title, state, day and person, and nothing else of the task', async () => {
    const answer = await portalTasksService.pending('org-a');
    expect(answer).toEqual({
      clients: [{ customerId: 'client-a', opsPortalClientId: '7' }],
      total: 1,
      tasks: [
        {
          id: 'task-1',
          customerId: 'client-a',
          title: 'Approve post: Winter sale',
          status: 'todo',
          priority: 'high',
          dueDate: '2026-12-30',
          assignee: { id: 'user-1', name: 'Asha', email: 'asha@example.com', isActive: true },
        },
      ],
    });
  });

  it('reads only linked clients of the key’s organization, and no finished task', async () => {
    await portalTasksService.pending('org-a');
    expect(db.socialCustomer.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
      deletedAt: null,
      opsPortalClientId: { not: null },
    });
    for (const [query] of [
      ...db.socialTask.findMany.mock.calls,
      ...db.socialTask.count.mock.calls,
    ]) {
      expect(query.where).toMatchObject({
        organizationId: 'org-a',
        customerId: { in: ['client-a'] },
        status: { not: 'done' },
      });
    }
    expect(db.user.findMany.mock.calls[0][0].where.organizationId).toBe('org-a');
  });

  it('asks for no client at all when none is linked', async () => {
    db.socialCustomer.findMany.mockResolvedValue([]);
    db.socialTask.findMany.mockReset().mockResolvedValue([]);
    db.socialTask.count.mockResolvedValue(0);
    expect(await portalTasksService.pending('org-a')).toEqual({
      clients: [],
      total: 0,
      tasks: [],
    });
    expect(db.socialTask.count.mock.calls[0][0].where.customerId).toEqual({ in: [] });
  });

  it('puts tasks without a day last, within one limit, and still counts them all', async () => {
    db.socialTask.count.mockResolvedValue(1500);
    const answer = await portalTasksService.pending('org-a');
    expect(answer.total).toBe(1500);
    const [dated, undated] = db.socialTask.findMany.mock.calls.map(([query]) => query);
    expect([dated.where.dueDate, dated.take]).toEqual([{ not: null }, PORTAL_TASKS_LIMIT]);
    expect([undated.where.dueDate, undated.take]).toEqual([null, PORTAL_TASKS_LIMIT - 1]);
  });

  it('says when the person has left, and when nobody is on it', async () => {
    db.socialTask.findMany
      .mockReset()
      .mockResolvedValueOnce([task(), task({ id: 'task-2', assigneeId: null, dueDate: null })])
      .mockResolvedValueOnce([]);
    db.user.findMany.mockResolvedValue([
      { id: 'user-1', name: '', email: 'asha@example.com', deletedAt: new Date() },
    ]);
    const { tasks } = await portalTasksService.pending('org-a');
    expect(tasks[0].assignee).toMatchObject({ name: 'asha', isActive: false });
    expect(tasks[1]).toMatchObject({ assignee: null, dueDate: null });
  });
});
