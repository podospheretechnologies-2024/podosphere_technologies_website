import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const AI_TEAM_QUEUE_NAME = 'social-ai-team-queue';
export const AI_TEAM_JOB = 'ai-team.run';
/** Daily: private copies of reels whose days are over (server/research/reels). */
export const REEL_SWEEP_JOB = 'research.sweep-reels';

export interface AiTeamJobData {
  /** Id of the SocialAiTeamJob. */
  id: string;
}

let queue: Queue | undefined;

export function getAiTeamQueue() {
  if (!queue) {
    queue = new Queue(AI_TEAM_QUEUE_NAME, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'fixed', delay: 30 * 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    });
  }
  return queue;
}

export function enqueueTeamJobs(ids: readonly string[]) {
  return getAiTeamQueue().addBulk(
    ids.map((id) => ({
      name: AI_TEAM_JOB,
      data: { id } satisfies AiTeamJobData,
      opts: { jobId: id },
    }))
  );
}

export async function closeAiTeamQueue() {
  await queue?.close();
  queue = undefined;
}
