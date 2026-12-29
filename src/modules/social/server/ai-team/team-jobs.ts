import 'server-only';
import { randomUUID } from 'node:crypto';
import { Prisma, type SocialAiTeamJob, type SocialAiTeamJobKind } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { ClientMessageLanguage, MadeFormat } from '../../config/ai-team';
import type { TeamJobInfo, TeamJobState } from '../../types/ai-team';
import { UnusableAnswerError } from '../ai/unusable-answer';
import { enqueueTeamJobs } from './team.queue';

/** What the person asked for, per kind of job. Stored as `request`. */
export interface TeamRequests {
  RESEARCH: { website: string | null; wish: string | null };
  MAKE: { format: MadeFormat; wish: string | null };
  REVIEW: Record<string, never>;
  MESSAGE: {
    kind: 'approval' | 'reply';
    language: ClientMessageLanguage;
    month: string;
    wish: string | null;
  };
  /** `topics`: what to look up in the news. */
  REPORT: { topics: string[]; wish: string | null };
  REEL: Record<string, never>;
  REEL_VERSION: { wish: string | null };
  /** `from` is 'YYYY-MM-DD'. */
  CALENDAR: { from: string; weeks: number; perWeek: number; wish: string | null };
}

/** Every reel has its own jobs. */
export const reelSubject = (studyId: string) => `reel:${studyId}`;
export const REPORT_SUBJECT = 'report';
export const CALENDAR_SUBJECT = 'calendar';

/** A new try of these that fails brings the version from before back. */
const KEEPS_VERSION: readonly SocialAiTeamJobKind[] = ['MAKE', 'REEL', 'REEL_VERSION'];

export const RESEARCH_SUBJECT = 'research';
export const MESSAGE_SUBJECT = 'client';

/** A run that takes this long has lost its worker. */
const STALE_RUN_MS = 15 * 60 * 1000;
/** A full month waits for its turn for minutes, not hours. */
const STALE_WAIT_MS = 2 * 60 * 60 * 1000;
const NOTE_LENGTH = 480;

export interface TeamTenant {
  organizationId: string;
  customerId: string;
}

/** A job without what was given to the AI, which is large and only the worker needs. */
export type TeamJob = Omit<SocialAiTeamJob, 'material'>;

export function activeKeyOf(customerId: string, kind: SocialAiTeamJobKind, subject: string) {
  return `${customerId}:${kind}:${subject}`;
}

export function isStale(
  job: Pick<SocialAiTeamJob, 'status' | 'startedAt' | 'updatedAt'>,
  now = Date.now()
): boolean {
  if (job.status === 'RUNNING')
    return (job.startedAt ?? job.updatedAt).getTime() < now - STALE_RUN_MS;
  return job.status === 'QUEUED' && job.updatedAt.getTime() < now - STALE_WAIT_MS;
}

export function isBusyJob(
  job: Pick<SocialAiTeamJob, 'status' | 'startedAt' | 'updatedAt'>
): boolean {
  return (job.status === 'QUEUED' || job.status === 'RUNNING') && !isStale(job);
}

export function toJobInfo(
  job: TeamJob,
  { outdated, aiReady }: { outdated: boolean; aiReady: boolean }
): TeamJobInfo {
  const info = (state: TeamJobState, note: string | null): TeamJobInfo => ({
    id: job.id,
    state,
    note,
    canStop: job.status === 'NEEDS_ANSWER' || isStale(job),
    wish: (job.request as { wish?: string | null } | null)?.wish ?? null,
    outdated,
    updatedAt: job.updatedAt.toISOString(),
  });
  if (isStale(job)) return info('FAILED', 'It stopped halfway. Start it again.');
  if (job.status === 'NEEDS_ANSWER' && aiReady) {
    return info('FAILED', 'This client has an AI key now. Start it again, and it is done at once.');
  }
  return info(job.status, job.note);
}

/** The jobs on screen, by subject. */
export async function loadActiveJobs(
  { organizationId, customerId }: TeamTenant,
  kind: SocialAiTeamJobKind,
  subjects: readonly string[]
): Promise<Map<string, TeamJob>> {
  if (subjects.length === 0) return new Map();
  const jobs = await prisma.socialAiTeamJob.findMany({
    where: {
      organizationId,
      customerId,
      activeKey: { in: subjects.map((subject) => activeKeyOf(customerId, kind, subject)) },
    },
    omit: { material: true },
  });
  return new Map(jobs.map((job) => [job.subject, job]));
}

type NewJob = {
  [Kind in SocialAiTeamJobKind]: { kind: Kind; subject: string; request: TeamRequests[Kind] };
}[SocialAiTeamJobKind] & {
  textKey?: string | null;
  /** Set for work that needs no AI. */
  done?: { output: Prisma.InputJsonValue; source: 'rules' };
};

/**
 * Puts a new job in the place of the one on screen. Null when that one is still being worked on, so
 * two people who press at the same time start one job.
 */
export async function replaceJob(
  tenant: TeamTenant,
  job: NewJob,
  userId: string | null
): Promise<string | null> {
  const { organizationId, customerId } = tenant;
  const activeKey = activeKeyOf(customerId, job.kind, job.subject);
  const id = randomUUID();
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.socialAiTeamJob.findFirst({
        where: { organizationId, customerId, activeKey },
        select: { id: true, status: true, startedAt: true, updatedAt: true },
      });
      if (current && isBusyJob(current)) return null;
      if (current) {
        const { count } = await tx.socialAiTeamJob.updateMany({
          where: { id: current.id, activeKey, updatedAt: current.updatedAt },
          data: { activeKey: null },
        });
        if (count === 0) return null;
      }
      await tx.socialAiTeamJob.create({
        data: {
          id,
          organizationId,
          customerId,
          kind: job.kind,
          subject: job.subject,
          activeKey,
          request: job.request as Prisma.InputJsonValue,
          textKey: job.textKey ?? null,
          createdById: userId,
          ...(job.done ? { status: 'READY' as const, ...job.done } : {}),
        },
      });
      return id;
    });
  } catch (error) {
    if ((error as { code?: unknown }).code === 'P2002') return null;
    throw error;
  }
}

/** Kinds that take minutes and cost the most. They have a queue of their own. */
const LONG_KINDS: readonly SocialAiTeamJobKind[] = ['REPORT', 'CALENDAR', 'REEL'];

/**
 * A busy or broken AI service may answer on the next try; everything else would end the same way.
 * Long work whose answer came too late or could not be used was paid for: a person decides again.
 */
export function isWorthAnotherTry(kind: SocialAiTeamJobKind, error: unknown): boolean {
  if (LONG_KINDS.includes(kind) && error instanceof UnusableAnswerError) return false;
  return !(error instanceof HttpError) || error.status >= 500 || error.status === 429;
}

/**
 * Hands jobs to the worker. When the queue is down they say so, instead of waiting forever.
 * `isLong`: for a report, a calendar or a reel.
 */
export async function startJobs(
  ids: readonly string[],
  { isLong = false }: { isLong?: boolean } = {}
): Promise<void> {
  if (ids.length === 0) return;
  try {
    await enqueueTeamJobs(ids, isLong);
  } catch (error) {
    for (const id of ids) await failJob(id, 'It could not start. Try again in a minute.');
    throw error;
  }
}

const OPEN = ['QUEUED', 'RUNNING', 'NEEDS_ANSWER'] as const;

/**
 * Ends a job with a reason for the screen. When the post or the reel had a version before, that one
 * comes back with everything a person changed in it: a new try that fails must not cost their work.
 */
export async function failJob(id: string, reason: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const job = await tx.socialAiTeamJob.findUnique({ where: { id }, omit: { material: true } });
    if (!job || !OPEN.some((status) => status === job.status)) return;
    const before =
      KEEPS_VERSION.includes(job.kind) && job.activeKey
        ? await tx.socialAiTeamJob.findFirst({
            where: {
              organizationId: job.organizationId,
              customerId: job.customerId,
              kind: job.kind,
              subject: job.subject,
              activeKey: null,
              status: { in: ['READY', 'ACCEPTED'] },
              createdAt: { lte: job.createdAt },
              id: { not: id },
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true },
          })
        : null;
    const { count } = await tx.socialAiTeamJob.updateMany({
      where: { id, status: job.status, activeKey: job.activeKey },
      data: {
        status: 'FAILED',
        note: reason.slice(0, NOTE_LENGTH),
        ...(before ? { activeKey: null } : {}),
      },
    });
    if (count && before) {
      await tx.socialAiTeamJob.update({
        where: { id: before.id },
        data: {
          activeKey: job.activeKey,
          note: `${reason} You see the version from before.`.slice(0, NOTE_LENGTH),
        },
      });
    }
  });
}

/** Stores only over the version that was read, so that nobody's change is lost. */
export async function saveJob(
  job: Pick<SocialAiTeamJob, 'id' | 'updatedAt'>,
  data: Prisma.SocialAiTeamJobUncheckedUpdateManyInput
): Promise<boolean> {
  const { count } = await prisma.socialAiTeamJob.updateMany({
    where: { id: job.id, updatedAt: job.updatedAt, activeKey: { not: null } },
    data,
  });
  return count > 0;
}

export const asJson = (value: unknown) => value as Prisma.InputJsonValue;
