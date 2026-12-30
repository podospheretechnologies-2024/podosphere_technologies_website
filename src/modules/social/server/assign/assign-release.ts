import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { SHARE_OUT_DAYS, SHARE_OUT_MAX } from '../../config/chat-assign';
import { notificationService } from '../notifications/notification.service';
import { assignNew, type AssignRequest } from './assign-engine';
import { eligibleMembers } from './assign-members';
import type { Db } from './assign-subject';

const DAY_MS = 24 * 60 * 60 * 1000;

type Freed = Pick<AssignRequest, 'kind' | 'id'> & { isOpen: boolean };

/**
 * Takes a client's chats and leads from people who may no longer open them, or they would be out of
 * everyone's sight but the admins'. Leads that are won or lost keep who had them. `userId`: only
 * this person's.
 */
async function freeLost(
  db: Db,
  organizationId: string,
  customerId: string,
  userId?: string
): Promise<Freed[]> {
  const owned = { organizationId, customerId, assigneeId: userId ?? { not: null } };
  const openLead = { stage: { notIn: ['won', 'lost'] } };
  const by = { distinct: ['assigneeId' as const], select: { assigneeId: true as const } };
  const [threadOwners, chatOwners, leadOwners] = await Promise.all([
    db.socialInboxThread.findMany({ where: owned, ...by }),
    db.whatsAppConversation.findMany({ where: owned, ...by }),
    db.socialLead.findMany({ where: { ...owned, ...openLead }, ...by }),
  ]);
  const ids = (rows: { assigneeId: string | null }[]) =>
    rows.flatMap((row) => row.assigneeId ?? []);
  const lost = async (right: 'inbox' | 'leads', owners: string[]) => {
    const may = await eligibleMembers(db, organizationId, customerId, right, owners);
    return owners.filter((id) => !may.has(id));
  };
  const lostChats = await lost('inbox', [...new Set([...ids(threadOwners), ...ids(chatOwners)])]);
  const lostLeads = await lost('leads', ids(leadOwners));
  const chatsWhere = { ...owned, assigneeId: { in: lostChats } };
  const leadsWhere = { ...owned, ...openLead, assigneeId: { in: lostLeads } };
  const free = { data: { assigneeId: null, assignedAt: null } };
  const since = new Date(Date.now() - SHARE_OUT_DAYS * DAY_MS);

  const threads = await db.socialInboxThread.findMany({
    where: chatsWhere,
    select: { id: true, kind: true, status: true, lastMessageAt: true },
  });
  const chats = await db.whatsAppConversation.findMany({
    where: chatsWhere,
    select: { id: true, lastInboundAt: true, optedOutAt: true },
  });
  const leads = await db.socialLead.findMany({
    where: leadsWhere,
    select: { id: true, createdAt: true },
  });
  if (threads.length > 0) await db.socialInboxThread.updateMany({ where: chatsWhere, ...free });
  if (chats.length > 0) await db.whatsAppConversation.updateMany({ where: chatsWhere, ...free });
  if (leads.length > 0) await db.socialLead.updateMany({ where: leadsWhere, ...free });
  return [
    ...threads.map(({ id, kind, status, lastMessageAt }) => ({
      kind: 'thread' as const,
      id,
      isOpen: kind !== 'comment' && status === 'open' && lastMessageAt >= since,
    })),
    ...chats.map(({ id, lastInboundAt, optedOutAt }) => ({
      kind: 'whatsapp' as const,
      id,
      isOpen: !optedOutAt && lastInboundAt !== null && lastInboundAt >= since,
    })),
    ...leads.map(({ id, createdAt }) => ({
      kind: 'lead' as const,
      id,
      isOpen: createdAt >= since,
    })),
  ];
}

const switchedOn = (organizationId: string) => ({
  organizationId,
  OR: [{ autoAssign: true }, { ownOnly: true }],
});

/**
 * After chats and leads came to another client, inside the same transaction. New messages give them
 * to someone again. Nothing happens at a client that uses neither switch.
 */
export async function freeLostAfterMove(
  db: Db,
  organizationId: string,
  customerId: string | null
): Promise<void> {
  if (!customerId) return;
  const settings = await db.socialChatAssignSettings.findFirst({
    where: { customerId, ...switchedOn(organizationId) },
    select: { id: true },
  });
  if (settings) await freeLost(db, organizationId, customerId);
}

const amount = (n: number) => `${n} chat${n === 1 ? '' : 's'} or lead${n === 1 ? '' : 's'}`;

/**
 * After a member lost a client, or a right on it: what they had there goes to the others, and
 * owners and admins hear how much. Only for clients that use one of the two switches. Never throws.
 */
export async function releaseMember(organizationId: string, userId: string): Promise<void> {
  try {
    const clients = await prisma.socialChatAssignSettings.findMany({
      where: switchedOn(organizationId),
      select: { customerId: true, autoAssign: true, customer: { select: { name: true } } },
    });
    for (const { customerId, autoAssign, customer } of clients) {
      const freed = await freeLost(prisma, organizationId, customerId, userId);
      if (freed.length === 0) continue;
      const got = new Map<string, number>();
      if (autoAssign) {
        for (const { kind, id } of freed.filter(({ isOpen }) => isOpen).slice(0, SHARE_OUT_MAX)) {
          const outcome = await assignNew({ kind, id, customerId, quiet: true });
          if (outcome.result !== 'assigned') continue;
          got.set(outcome.assigneeId, (got.get(outcome.assigneeId) ?? 0) + 1);
        }
      }
      const shared = [...got.values()].reduce((sum, n) => sum + n, 0);
      const left = freed.length - shared;
      const base = { organizationId, customerId, type: 'alert', email: false } as const;
      for (const [recipientUserId, n] of got) {
        await notificationService.create({
          ...base,
          recipientUserId,
          content: `${customer.name}: you got ${amount(n)} of someone who no longer works on this client.`,
          link: '/dashboard/social/inbox',
        });
      }
      await notificationService.create({
        ...base,
        adminOnly: true,
        content: `${customer.name}: ${amount(freed.length)} lost the person who had them. ${shared} went to others in the team${left > 0 ? `, ${left} ${left === 1 ? 'has' : 'have'} nobody now` : ''}.`,
        link: '/dashboard/social/settings?tab=assign',
      });
    }
  } catch (error) {
    console.error(`[assign] the chats of ${userId} were not all given to others`, error);
  }
}
