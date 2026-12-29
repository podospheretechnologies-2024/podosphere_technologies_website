import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';

export const PORTAL_TASKS_LIMIT = 1000;

const select = {
  id: true,
  title: true,
  status: true,
  priority: true,
  dueDate: true,
  assigneeId: true,
  customerId: true,
} satisfies Prisma.SocialTaskSelect;

export const portalTasksService = {
  /**
   * Unfinished growth desk tasks for the portal's HR page, the nearest due date first.
   * Leaves out the detail, notes and link: they can hold budgets and other private text.
   */
  async pending(organizationId: string) {
    // Only clients linked in the portal are shared with it.
    const customers = await prisma.socialCustomer.findMany({
      where: { organizationId, deletedAt: null, opsPortalClientId: { not: null } },
      select: { id: true, opsPortalClientId: true },
    });
    const where = {
      organizationId,
      customerId: { in: customers.map((row) => row.id) },
      status: { not: 'done' },
    } satisfies Prisma.SocialTaskWhereInput;
    const [total, dated] = await Promise.all([
      prisma.socialTask.count({ where }),
      prisma.socialTask.findMany({
        where: { ...where, dueDate: { not: null } },
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        take: PORTAL_TASKS_LIMIT,
        select,
      }),
    ]);
    // MySQL sorts empty dates first, so these are asked for on their own.
    const room = PORTAL_TASKS_LIMIT - dated.length;
    const undated = room
      ? await prisma.socialTask.findMany({
          where: { ...where, dueDate: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: room,
          select,
        })
      : [];
    const rows = [...dated, ...undated];

    const userIds = [...new Set(rows.flatMap((row) => row.assigneeId ?? []))];
    const users = userIds.length
      ? await prisma.user.findMany({
          where: { organizationId, id: { in: userIds } },
          select: { id: true, name: true, email: true, deletedAt: true },
        })
      : [];
    const assignees = new Map(
      users.map(({ id, name, email, deletedAt }) => [
        id,
        // The portal finds the same person by email, and does not show it.
        { id, name: (name || email).split('@')[0], email, isActive: !deletedAt },
      ])
    );

    return {
      // So that the portal notices a link that only it still has, instead of showing 0 tasks.
      clients: customers.map((row) => ({
        customerId: row.id,
        opsPortalClientId: row.opsPortalClientId,
      })),
      total,
      tasks: rows.map((row) => ({
        id: row.id,
        customerId: row.customerId,
        title: row.title,
        status: row.status,
        priority: row.priority,
        dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
        assignee: (row.assigneeId && assignees.get(row.assigneeId)) || null,
      })),
    };
  },
};
