import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const AI_TEAM_QUEUE_NAME = 'social-ai-team-queue';
/** Reports, calendars and reels take minutes each; the short work must not wait for them. */
export const AI_TEAM_LONG_QUEUE_NAME = 'social-ai-team-long-queue';
export const AI_TEAM_JOB = 'ai-team.run';
/** Daily: private copies of reels whose days are over (server/research/reels). */
export const REEL_SWEEP_JOB = 'research.sweep-reels';

export interface AiTeamJobData {
  /** Id of the SocialAiTeamJob. */
  id: string;
}

const queues = new Map<string, Queue>();

function queueOf(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'fixed', delay: 30 * 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    });
    queues.set(name, queue);
  }
  return queue;
}

export const getAiTeamQueue = () => queueOf(AI_TEAM_QUEUE_NAME);
export const getAiTeamLongQueue = () => queueOf(AI_TEAM_LONG_QUEUE_NAME);

export function enqueueTeamJobs(ids: readonly string[], isLong = false) {
  return (isLong ? getAiTeamLongQueue() : getAiTeamQueue()).addBulk(
    ids.map((id) => ({
      name: AI_TEAM_JOB,
      data: { id } satisfies AiTeamJobData,
      opts: { jobId: id },
    }))
  );
}

export async function closeAiTeamQueues() {
  await Promise.all([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}
