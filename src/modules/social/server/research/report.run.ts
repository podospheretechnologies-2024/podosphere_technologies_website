import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import type { Prepared } from '../ai-team/team-run.service';
import type { ResearchReport } from '../../types/research';
export const REPORT_SHAPE = {};
export async function prepareReport(_job: SocialAiTeamJob): Promise<Prepared> { throw new Error('todo'); }
export async function reportResult(_job: SocialAiTeamJob, _answer: unknown, _extra: object | undefined): Promise<ResearchReport> { throw new Error('todo'); }
