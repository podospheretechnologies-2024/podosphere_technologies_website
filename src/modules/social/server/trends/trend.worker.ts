import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { closeTrendQueue, getTrendQueue, TREND_JOB, TREND_QUEUE_NAME } from './trend.queue';
import { trendReadService } from './trend-read.service';

/** 01:30 UTC is 7:00 in India, before the working day. */
const DAILY_READ_PATTERN = '30 1 * * *';

export function processJob(job: Pick<Job, 'name'>) {
  if (job.name !== TREND_JOB.read) throw new Error(`Unknown job "${job.name}"`);
  return trendReadService.run();
}

export async function startTrendWorker(): Promise<{ close(): Promise<void> }> {
  const queue = getTrendQueue();
  await queue.upsertJobScheduler(
    TREND_JOB.read,
    { pattern: DAILY_READ_PATTERN, tz: 'UTC' },
    { name: TREND_JOB.read }
  );

  // One at a time, so that two reads never overlap.
  const worker = new Worker(TREND_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    concurrency: 1,
  });
  worker.on('failed', (job, error) => {
    console.error(`[trends-worker] ${job?.name} failed: ${error.message}`);
  });
  worker.on('completed', (job) => {
    console.log(`[trends-worker] ${job.name} completed`);
  });

  return {
    async close() {
      await worker.close();
      await closeTrendQueue();
    },
  };
}
