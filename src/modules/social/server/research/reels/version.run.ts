import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { ReelVersion } from '../../../types/research';
import { brandKitService } from '../../ai/brand-kit.service';
import { brandKitText } from '../../ai/campaign-theme.service';
import type { TeamRequests, TeamTenant } from '../../ai-team/team-jobs';
import type { Prepared } from '../../ai-team/team-run.service';
import { lastBreakdown, lastVersion, studyOfJob } from './reel.store';
import {
  cleanVersion,
  originalsOf,
  VERSION_TASK,
  VersionFormat,
  versionInput,
} from './version.prompt';

/** The answer in the work file, for a client without an AI key. */
export const VERSION_SHAPE = {
  title: '',
  hook: '',
  scenes: [{ timecode: '0-3s', visual: '', onScreenText: '' }],
  voiceover: '',
  cta: '',
  sound: '',
  needs: [''],
  caption: '',
  hashtags: [''],
};

/** Kept with the job, so that the check still knows the original when its reel is taken apart again. */
interface VersionExtra {
  originals: string[];
  handle: string | null;
}

const scopeOf = ({ organizationId, customerId }: TeamTenant): ClientScope => ({
  organizationId,
  customerIds: [customerId],
});
const wishOf = (job: SocialAiTeamJob) =>
  (job.request as unknown as TeamRequests['REEL_VERSION']).wish;

function loadName({ organizationId, customerId }: TeamTenant) {
  return prisma.socialCustomer
    .findFirst({ where: { id: customerId, organizationId }, select: { name: true } })
    .then((customer) => customer?.name ?? '');
}

export async function prepareVersion(job: SocialAiTeamJob): Promise<Prepared> {
  const study = await studyOfJob(job);
  const wish = wishOf(job);
  const [reel, before, clientName, kit] = await Promise.all([
    lastBreakdown(job, study.id),
    wish ? lastVersion(job, study.id) : null,
    loadName(job),
    brandKitService.get(scopeOf(job)),
  ]);
  if (!reel) throw new HttpError(409, 'Take the reel apart first.');
  return {
    task: VERSION_TASK,
    input: versionInput({ clientName, reel, wish, before: before?.version ?? null }),
    format: VersionFormat,
    // An empty kit falls back to the agency's own, whose facts must not end up in the client's reel.
    brandKit: Object.values(kit).some((value) => value?.trim()) ? 'include' : 'omit',
    extra: {
      originals: originalsOf(reel, study.caption),
      // Our own name is no name of somebody else.
      handle: study.origin === 'OWN' ? null : study.handle,
    } satisfies VersionExtra,
  };
}

export async function versionResult(
  job: SocialAiTeamJob,
  answer: unknown,
  extra: object | undefined
): Promise<ReelVersion> {
  const { originals, handle } = (extra ?? {}) as Partial<VersionExtra>;
  if (!originals) throw new HttpError(422, 'The reel it was made from is gone. Start it again.');
  const [clientName, brandKit, kit] = await Promise.all([
    loadName(job),
    brandKitText(scopeOf(job)),
    brandKitService.get(scopeOf(job)),
  ]);
  const version = cleanVersion(
    VersionFormat.parse(answer),
    { texts: originals, handle: handle ?? null },
    {
      known: [clientName, brandKit, wishOf(job)].filter(Boolean).join('\n'),
      avoid: kit.words_to_avoid ?? '',
    }
  );
  if (!version) {
    throw new HttpError(
      422,
      'What the AI wrote came too close to the original or had facts nobody gave, so it was not kept. Try again, or say in your wish what it should be about.'
    );
  }
  return version;
}
