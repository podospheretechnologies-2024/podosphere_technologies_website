import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { LEADS_PAGE_SIZE } from '../../config/leads';
import { inboxService } from '../inbox/inbox.service';
import type { LeadBoardQuery } from '../inbox/inbox.schema';
import { leadWhere } from './lead-filter';

export const leadBoardService = {
  /** One page of leads, newest first, with how many there are in every stage and all sources. */
  async get(scope: ClientScope, { before, beforeId, ...filter }: LeadBoardQuery) {
    const [leads, stages, sources] = await Promise.all([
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
        where: scopeWhere(scope),
        orderBy: { source: 'asc' },
      }),
    ]);
    return {
      leads,
      more: leads.length === LEADS_PAGE_SIZE,
      counts: Object.fromEntries(stages.map((row) => [row.stage, row._count._all])),
      sources: sources.map((row) => row.source),
    };
  },
};
