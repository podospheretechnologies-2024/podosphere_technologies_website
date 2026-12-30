import 'server-only';
import type { Db } from './assign-subject';

/** The right that opens a chat, and the one that opens a lead. */
export type AssignRight = 'inbox' | 'leads';

/** Who of these people may open this client's chats, or its leads. */
export async function eligibleMembers(
  db: Db,
  organizationId: string,
  customerId: string,
  right: AssignRight,
  userIds: readonly string[]
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const users = await db.user.findMany({
    where: { id: { in: [...userIds] }, organizationId, deletedAt: null },
    select: {
      id: true,
      role: true,
      clientMemberships: { where: { customerId }, select: { permissions: true } },
    },
  });
  return new Set(
    users
      .filter(
        ({ role, clientMemberships }) =>
          role !== 'MEMBER' ||
          clientMemberships.some(
            ({ permissions }) => Array.isArray(permissions) && permissions.includes(right)
          )
      )
      .map(({ id }) => id)
  );
}
