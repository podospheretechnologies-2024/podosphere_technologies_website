import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import type { Prepared } from '../../ai-team/team-run.service';
import type { ReelVersion } from '../../../types/research';
export const VERSION_SHAPE = {};
export async function prepareVersion(_job: SocialAiTeamJob): Promise<Prepared> { throw new Error('todo'); }
export async function versionResult(_job: SocialAiTeamJob, _answer: unknown, _extra: object | undefined): Promise<ReelVersion> { throw new Error('todo'); }
