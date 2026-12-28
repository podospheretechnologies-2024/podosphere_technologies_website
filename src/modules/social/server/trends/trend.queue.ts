import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const TREND_QUEUE_NAME = 'social-trends-queue';

export const TREND_JOB = {
  /** Reads every source of the Trends page. */
  read: 'trends.read',
} as const;

let queue: Queue | undefined;

export function getTrendQueue() {
  if (!queue) {
    queue = new Queue(TREND_QUEUE_NAME, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        // Sources that were read well are skipped by the next try.
        attempts: 3,
        backoff: { type: 'fixed', delay: 30 * 60 * 1000 },
        removeOnComplete: { age: 24 * 60 * 60, count: 50 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    });
  }
  return queue;
}

export async function closeTrendQueue() {
  await queue?.close();
  queue = undefined;
}
