import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { LEADS_PAGE_SIZE } from '../../config/leads';
import { inboxService } from '../inbox/inbox.service';
import type { LeadBoardQuery } from '../inbox/inbox.schema';
import { listLeadMembers } from '../inbox/inbox-members';
import { leadWhere } from './lead-filter';

async function teamOf(organizationId: string, customerId: string) {
  const settings = await prisma.socialChatAssignSettings.findUnique({
    where: { customerId },
    select: { autoAssign: true, ownOnly: true },
  });
  return settings?.autoAssign || settings?.ownOnly
    ? listLeadMembers(organizationId, customerId)
    : [];
}

export const leadBoardService = {
  /** One page of leads, newest first, with how many there are in every stage and all sources. */
  async get(scope: ClientScope, { before, beforeId, ...filter }: LeadBoardQuery) {
    const customerId = singleAssignedCustomerId(scope);
    const [leads, stages, sources, team] = await Promise.all([
      inboxService.listLeads(scope, {
        ...filter,
        before: before && beforeId ? { createdAt: new Date(before), id: beforeId } : undefined,
        withAnswers: true,
      }),
      prisma.socialLead.groupBy({
        by: ['stage'],
        where: leadWhere(scope, filter),
        _count: { _all: true },
      }),
      prisma.socialLead.groupBy({
        by: ['source'],
        where: leadWhere(scope),
        orderBy: { source: 'asc' },
      }),
      customerId ? teamOf(scope.organizationId, customerId) : [],
    ]);
    return {
      leads,
      more: leads.length === LEADS_PAGE_SIZE,
      counts: Object.fromEntries(stages.map((row) => [row.stage, row._count._all])),
      sources: sources.map((row) => row.source),
      /** Who can get a lead. Empty with leads of several clients, and where chats are not shared out. */
      team,
    };
  },
};
