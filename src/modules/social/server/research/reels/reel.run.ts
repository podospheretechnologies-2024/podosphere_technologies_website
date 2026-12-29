import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import type { ReelBreakdown } from '../../../types/research';
/** Watches and listens to one reel. Runs in the worker; the job is REEL "reel:<study id>". */
export async function runReel(_job: SocialAiTeamJob): Promise<ReelBreakdown> { throw new Error('todo'); }
