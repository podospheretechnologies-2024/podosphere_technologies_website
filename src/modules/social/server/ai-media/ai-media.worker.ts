import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { AI_MEDIA_QUEUE_NAME, closeAiMediaQueue, type AiMediaJobData } from './ai-media.queue';
import { runAiMediaJob } from './ai-media.run';

export async function startAiMediaWorker(): Promise<{ close(): Promise<void> }> {
  const worker = new Worker(
    AI_MEDIA_QUEUE_NAME,
    (job: Job<AiMediaJobData>) => runAiMediaJob(job.data.jobId),
    { connection: createQueueConnection(), concurrency: 2 }
  );
  worker.on('failed', (job, error) => {
    console.error(`[ai-media-worker] ${job?.id} failed: ${error.message}`);
  });
  return {
    async close() {
      await worker.close();
      await closeAiMediaQueue();
    },
  };
}
