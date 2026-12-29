import 'server-only';
import type { SocialAiTeamJob } from '@/generated/prisma/client';
import type { Prepared } from '../ai-team/team-run.service';
import type { CalendarPlan } from '../../types/research';
export const CALENDAR_SHAPE = {};
export async function prepareCalendar(_job: SocialAiTeamJob): Promise<Prepared> { throw new Error('todo'); }
export async function calendarResult(_job: SocialAiTeamJob, _answer: unknown, _extra: object | undefined): Promise<CalendarPlan> { throw new Error('todo'); }
