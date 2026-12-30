import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { SHARE_OUT_DAYS, SHARE_OUT_MAX } from '../../config/chat-assign';
import type { ShareOutResult } from '../../types/chat-assign';
import type { AutoOwner } from '../inbox/inbox-auto-admin.service';
import { assignNew, type AssignRequest } from './assign-engine';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Open chats and leads of the last weeks that nobody has: the kinds that new ones are given out in. */
function unassignedWhere({ organizationId, customerId }: AutoOwner, withCrmChats: boolean) {
  const since = { gte: new Date(Date.now() - SHARE_OUT_DAYS * DAY_MS) };
  const nobody = { organizationId, customerId, assigneeId: null };
  return {
    thread: { ...nobody, status: 'open', kind: 'dm', lastMessageAt: since },
    whatsapp: {
      ...nobody,
      lastInboundAt: since,
      optedOutAt: null,
      ...(withCrmChats ? {} : { crmNumberId: '' }),
    },
    lead: { ...nobody, stage: { notIn: ['won', 'lost'] }, createdAt: since },
  };
}

export async function countUnassigned(owner: AutoOwner, withCrmChats: boolean): Promise<number> {
  const where = unassignedWhere(owner, withCrmChats);
  const counts = await Promise.all([
    prisma.socialInboxThread.count({ where: where.thread }),
    prisma.whatsAppConversation.count({ where: where.whatsapp }),
    prisma.socialLead.count({ where: where.lead }),
  ]);
  return counts.reduce((sum, count) => sum + count, 0);
}

/** An admin asked for it: gives those to the team by the same rules, the oldest first, no alerts. */
export async function shareOut(owner: AutoOwner): Promise<ShareOutResult> {
  const { customerId } = owner;
  const settings = await prisma.socialChatAssignSettings.findUnique({ where: { customerId } });
  if (!settings?.autoAssign) {
    throw new HttpError(400, 'Switch on “Share new chats and leads out to the team” first');
  }
  const where = unassignedWhere(owner, settings.assignCrmChats);
  const take = SHARE_OUT_MAX;
  const [threads, chats, leads] = await Promise.all([
    prisma.socialInboxThread.findMany({
      where: where.thread,
      select: { id: true },
      orderBy: { lastMessageAt: 'asc' },
      take,
    }),
    prisma.whatsAppConversation.findMany({
      where: where.whatsapp,
      select: { id: true },
      orderBy: { lastInboundAt: 'asc' },
      take,
    }),
    prisma.socialLead.findMany({
      where: where.lead,
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take,
    }),
  ]);
  const requests: Pick<AssignRequest, 'kind' | 'id'>[] = [
    ...threads.map(({ id }) => ({ kind: 'thread' as const, id })),
    ...chats.map(({ id }) => ({ kind: 'whatsapp' as const, id })),
    ...leads.map(({ id }) => ({ kind: 'lead' as const, id })),
  ];
  let shared = 0;
  for (const request of requests.slice(0, take)) {
    const { result } = await assignNew({ ...request, customerId, quiet: true });
    if (result === 'assigned') shared += 1;
  }
  return { shared, left: await countUnassigned(owner, settings.assignCrmChats) };
}
