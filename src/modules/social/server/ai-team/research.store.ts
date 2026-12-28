import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { TeamResearch } from '../../types/ai-team';
import { ideaLines } from './research.prompt';
import { activeKeyOf, RESEARCH_SUBJECT, type TeamTenant } from './team-jobs';

/** What was seen in a market is old after two months. */
const IDEAS_DAYS = 60;

/** The ideas for posts that a person picked from the newest research. */
export async function loadIdeaLines({ organizationId, customerId }: TeamTenant): Promise<string[]> {
  try {
    const job = await prisma.socialAiTeamJob.findFirst({
      where: {
        organizationId,
        customerId,
        activeKey: activeKeyOf(customerId, 'RESEARCH', RESEARCH_SUBJECT),
        status: { in: ['READY', 'ACCEPTED'] },
        createdAt: { gte: new Date(Date.now() - IDEAS_DAYS * 24 * 60 * 60 * 1000) },
      },
      select: { output: true },
    });
    return ideaLines((job?.output as unknown as TeamResearch | null)?.ideas ?? []);
  } catch (error) {
    console.error('[ai-team] could not load the picked ideas', error);
    return []; // A plan without them is better than no plan.
  }
}
