import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import type { TeamTenant } from '../ai-team/team-jobs';

/**
 * Everything of the Research page of a client that is deleted: texts the team gave, reels with their
 * videos, and what the AI made of them. Returns the keys of the videos, to delete the files once the
 * rows are gone. A job that still runs finds its row gone and stores nothing.
 */
export async function forgetResearch(
  tx: Prisma.TransactionClient,
  { organizationId, customerId }: TeamTenant
): Promise<string[]> {
  const where = { organizationId, customerId };
  const videos = await tx.socialReelStudy.findMany({
    where: { ...where, fileKey: { not: null } },
    select: { fileKey: true },
  });
  await tx.socialResearchSource.deleteMany({ where });
  await tx.socialAiTeamJob.deleteMany({
    where: { ...where, kind: { in: ['REPORT', 'REEL', 'REEL_VERSION', 'CALENDAR'] } },
  });
  await tx.socialReelStudy.deleteMany({ where });
  return videos.flatMap(({ fileKey }) => fileKey ?? []);
}
