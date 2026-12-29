import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const GOOGLE_ADS_QUEUE_NAME = 'social-google-ads-queue';

export const GOOGLE_ADS_JOB = { sync: 'google.ads.sync' };

let queue: Queue | undefined;

export function getGoogleAdsQueue() {
  if (!queue) {
    queue = new Queue(GOOGLE_ADS_QUEUE_NAME, {
      connection: createQueueConnection(),
      // One try: a refused account is asked again by the next run, and every try costs calls.
      defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: 20 },
    });
  }
  return queue;
}

export async function closeGoogleAdsQueue() {
  await queue?.close();
  queue = undefined;
}
