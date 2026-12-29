import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { reelStudyService } from '../research/reels/study.service';
import {
  AI_TEAM_QUEUE_NAME,
  closeAiTeamQueue,
  getAiTeamQueue,
  REEL_SWEEP_JOB,
  type AiTeamJobData,
} from './team.queue';
import { teamRunService } from './team-run.service';

/** 21:40 UTC is 3:10 at night in India. */
const REEL_SWEEP_PATTERN = '40 21 * * *';

export function processJob(
  job: Pick<Job<AiTeamJobData>, 'name' | 'data' | 'attemptsMade' | 'opts'>
): Promise<unknown> {
  if (job.name === REEL_SWEEP_JOB) return reelStudyService.sweepVideos();
  const isLastTry = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
  return teamRunService.run(job.data.id, isLastTry);
}

export async function startAiTeamWorker(): Promise<{ close(): Promise<void> }> {
  await getAiTeamQueue().upsertJobScheduler(
    REEL_SWEEP_JOB,
    { pattern: REEL_SWEEP_PATTERN, tz: 'UTC' },
    { name: REEL_SWEEP_JOB }
  );
  // Two at a time: a month of posts is done in minutes, and one client's key is not flooded.
  const worker = new Worker<AiTeamJobData>(AI_TEAM_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    concurrency: 2,
  });
  worker.on('failed', (job, error) => {
    console.error(`[ai-team-worker] ${job?.id} failed: ${error.message}`);
  });
  return {
    async close() {
      await worker.close();
      await closeAiTeamQueue();
    },
  };
}
