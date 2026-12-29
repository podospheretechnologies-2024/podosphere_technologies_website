import 'server-only';
import type { SocialAiTeamJobKind, SocialReelStudy } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { ReelBreakdown, ReelVersion } from '../../../types/research';
import { reelSubject, type TeamTenant } from '../../ai-team/team-jobs';

const SUBJECT_START = reelSubject('');

/**
 * Kept with our version while a draft is made of it, so that a draft whose server stopped halfway is
 * found again. `since` is there only while somebody works on it. Never sent to the browser.
 */
export interface DraftClaim {
  group: string;
  since?: string;
}

export const NO_VIDEO_LEFT = 'The video of this reel was deleted. Add the reel again first.';

export async function findStudy(
  { organizationId, customerId }: TeamTenant,
  id: string
): Promise<SocialReelStudy> {
  const study = await prisma.socialReelStudy.findFirst({
    where: { id, organizationId, customerId },
  });
  if (!study) throw new HttpError(404, 'This reel is not there any more.');
  return study;
}

/** The study a job works on. */
export function studyOfJob(job: TeamTenant & { subject: string }): Promise<SocialReelStudy> {
  return findStudy(job, job.subject.slice(SUBJECT_START.length));
}

/** Key of the private copy; null once its days are over, also before the daily clean-up came by. */
export function videoKey(study: Pick<SocialReelStudy, 'fileKey' | 'fileUntil'>): string | null {
  const isOver = study.fileUntil !== null && study.fileUntil.getTime() <= Date.now();
  return isOver ? null : study.fileKey;
}

/** The newest answer that was finished; it stays on screen while a new one is made. */
function lastDone(
  { organizationId, customerId }: TeamTenant,
  kind: SocialAiTeamJobKind,
  studyId: string
) {
  return prisma.socialAiTeamJob.findFirst({
    where: {
      organizationId,
      customerId,
      kind,
      subject: reelSubject(studyId),
      status: { in: ['READY', 'ACCEPTED'] },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, output: true, updatedAt: true },
  });
}

export async function lastBreakdown(tenant: TeamTenant, studyId: string) {
  const job = await lastDone(tenant, 'REEL', studyId);
  return (job?.output ?? null) as unknown as ReelBreakdown | null;
}

export async function lastVersion(tenant: TeamTenant, studyId: string) {
  const job = await lastDone(tenant, 'REEL_VERSION', studyId);
  if (!job?.output) return null;
  const { saving, ...version } = job.output as unknown as ReelVersion & { saving?: DraftClaim };
  return { id: job.id, updatedAt: job.updatedAt, version, saving: saving ?? null };
}
