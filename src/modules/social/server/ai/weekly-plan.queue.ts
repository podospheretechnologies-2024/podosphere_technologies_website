import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const AI_WEEKLY_PLAN_QUEUE_NAME = 'social-ai-weekly-plan-queue';

export const AI_WEEKLY_PLAN_JOB = {
  /** Generate a week of DRAFT posts for one client. */
  generate: 'ai.weekly-plan.generate',
  /** Cron: enqueue generate jobs for every client with active channels. */
  sweep: 'ai.weekly-plan.sweep',
  /** One week of a campaign theme's month; it queues the next week when it is done. */
  campaignWeek: 'ai.weekly-plan.campaign-week',
} as const;

export interface WeeklyPlanJobData {
  organizationId: string;
  customerId: string;
}

export interface CampaignWeekJobData {
  organizationId: string;
  customerId: string;
  themeId: string;
  /** `draftRunId` of the theme: a job of an earlier run does nothing. */
  runId: string;
  /** Position in the weeks of the run. */
  index: number;
}

/** The job id makes a week that is queued twice run once. */
export function enqueueCampaignWeek(payload: CampaignWeekJobData) {
  return getWeeklyPlanQueue().add(AI_WEEKLY_PLAN_JOB.campaignWeek, payload, {
    jobId: `campaign_${payload.runId}_${payload.index}`,
    removeOnComplete: true,
    removeOnFail: true,
  });
}

let queue: Queue | undefined;

export function getWeeklyPlanQueue() {
  if (!queue) {
    queue = new Queue(AI_WEEKLY_PLAN_QUEUE_NAME, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 1000 * 60 },
        removeOnComplete: { age: 24 * 60 * 60, count: 500 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    });
  }
  return queue;
}

export async function closeWeeklyPlanQueue() {
  await queue?.close();
  queue = undefined;
}
