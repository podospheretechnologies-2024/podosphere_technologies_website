import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { TeamResearch } from '../../types/ai-team';
import { ideaLines } from './research.prompt';
import type { TeamTenant } from './team-jobs';

/** What was seen in a market is old after two months. */
const IDEAS_DAYS = 60;

/**
 * The newest research that was finished. A new one that still runs or did not work never takes away
 * what a person picked before.
 */
export function loadLastResearch({ organizationId, customerId }: TeamTenant) {
  return prisma.socialAiTeamJob.findFirst({
    where: {
      organizationId,
      customerId,
      kind: 'RESEARCH',
      status: { in: ['READY', 'ACCEPTED'] },
      createdAt: { gte: new Date(Date.now() - IDEAS_DAYS * 24 * 60 * 60 * 1000) },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, updatedAt: true, output: true },
  });
}

/** The ideas for posts that a person picked from the newest research. */
export async function loadIdeaLines(tenant: TeamTenant): Promise<string[]> {
  try {
    const client = await prisma.socialCustomer.findFirst({
      where: { id: tenant.customerId, organizationId: tenant.organizationId },
      select: { aiTeamEnabled: true },
    });
    if (!client?.aiTeamEnabled) return [];
    const job = await loadLastResearch(tenant);
    return ideaLines((job?.output as unknown as TeamResearch | null)?.ideas ?? []);
  } catch (error) {
    console.error('[ai-team] could not load the picked ideas', error);
    return []; // A plan without them is better than no plan.
  }
}
