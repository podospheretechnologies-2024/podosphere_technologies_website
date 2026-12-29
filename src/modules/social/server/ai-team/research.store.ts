import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { TeamResearch } from '../../types/ai-team';
import type { ResearchReport } from '../../types/research';
import { ideaLines } from './research.prompt';
import type { TeamTenant } from './team-jobs';

/** What was seen in a market is old after two months. */
const IDEAS_DAYS = 60;

/** The newest one that was finished. */
function loadLast({ organizationId, customerId }: TeamTenant, kind: 'RESEARCH' | 'REPORT') {
  return prisma.socialAiTeamJob.findFirst({
    where: {
      organizationId,
      customerId,
      kind,
      status: { in: ['READY', 'ACCEPTED'] },
      createdAt: { gte: new Date(Date.now() - IDEAS_DAYS * 24 * 60 * 60 * 1000) },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, updatedAt: true, output: true },
  });
}

/**
 * The newest research that was finished. A new one that still runs or did not work never takes away
 * what a person picked before.
 */
export const loadLastResearch = (tenant: TeamTenant) => loadLast(tenant, 'RESEARCH');

/** The newest report of the Research page, in the same way. */
export const loadLastReport = (tenant: TeamTenant) => loadLast(tenant, 'REPORT');

/** The ideas for posts that a person picked from the newest research and the newest report. */
export async function loadIdeaLines(tenant: TeamTenant): Promise<string[]> {
  try {
    const client = await prisma.socialCustomer.findFirst({
      where: { id: tenant.customerId, organizationId: tenant.organizationId },
      select: { aiTeamEnabled: true },
    });
    if (!client?.aiTeamEnabled) return [];
    const [research, report] = await Promise.all([
      loadLastResearch(tenant),
      loadLastReport(tenant),
    ]);
    return ideaLines([
      ...((research?.output as unknown as TeamResearch | null)?.ideas ?? []),
      ...((report?.output as unknown as ResearchReport | null)?.ideas ?? []),
    ]);
  } catch (error) {
    console.error('[ai-team] could not load the picked ideas', error);
    return []; // A plan without them is better than no plan.
  }
}
