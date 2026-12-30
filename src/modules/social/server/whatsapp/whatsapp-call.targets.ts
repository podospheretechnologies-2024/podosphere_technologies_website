import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { CALL_ADMINS_AFTER_MS } from '../../config/whatsapp-calls';
import { isHere } from './whatsapp-call.presence';

export interface RingTarget {
  userId: string;
  ringAt: Date;
}

/**
 * Whose screens a call rings on. The person of the chat first, and owners and admins when they do
 * not take it, or at once when that person has no page open. A chat that nobody has rings for everyone who may see it.
 */
export async function ringTargets(
  {
    organizationId,
    customerId,
    assigneeId,
  }: { organizationId: string; customerId: string | null; assigneeId: string | null },
  now = new Date()
): Promise<RingTarget[]> {
  const [users, settings] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId, deletedAt: null },
      select: {
        id: true,
        role: true,
        clientMemberships: {
          where: { customerId: customerId ?? '' },
          select: { permissions: true },
        },
      },
    }),
    customerId
      ? prisma.socialChatAssignSettings.findUnique({
          where: { customerId },
          select: { ownOnly: true, membersSeeUnassigned: true },
        })
      : null,
  ]);
  const admins = users.filter(({ role }) => role !== 'MEMBER').map(({ id }) => id);
  const members = users
    .filter(
      ({ role, clientMemberships }) =>
        role === 'MEMBER' &&
        clientMemberships.some(
          ({ permissions }) => Array.isArray(permissions) && permissions.includes('inbox')
        )
    )
    .map(({ id }) => id);
  const ring = (userIds: string[], ringAt = now) => userIds.map((userId) => ({ userId, ringAt }));

  if (assigneeId && [...admins, ...members].includes(assigneeId)) {
    const wait = (await isHere(assigneeId)) ? CALL_ADMINS_AFTER_MS : 0;
    return [
      ...ring([assigneeId]),
      ...ring(
        admins.filter((id) => id !== assigneeId),
        new Date(now.getTime() + wait)
      ),
    ];
  }
  const membersToo = !settings?.ownOnly || settings.membersSeeUnassigned;
  return ring([...admins, ...(membersToo ? members : [])]);
}
