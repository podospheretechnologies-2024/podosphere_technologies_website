import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { AI_TEAM_QUEUE_NAME, closeAiTeamQueue, type AiTeamJobData } from './team.queue';
import { teamRunService } from './team-run.service';

export function processJob(job: Pick<Job<AiTeamJobData>, 'data' | 'attemptsMade' | 'opts'>) {
  const isLastTry = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
  return teamRunService.run(job.data.id, isLastTry);
}

export async function startAiTeamWorker(): Promise<{ close(): Promise<void> }> {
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
