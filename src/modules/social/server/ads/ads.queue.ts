import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const ADS_QUEUE_NAME = 'social-ads-queue';

export const ADS_JOB = {
  syncStructure: 'meta.ads.structure',
  syncInsights: 'meta.ads.insights.daily',
  readRange: 'meta.ads.insights.range',
};

export interface AdsRangeJob {
  adAccountId: string;
  /** First day (YYYY-MM-DD) that somebody looks at. */
  since: string;
}

let queue: Queue | undefined;

export function getAdsQueue() {
  if (!queue) {
    queue = new Queue(ADS_QUEUE_NAME, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 * 60 },
        removeOnComplete: true,
      },
    });
  }
  return queue;
}

/** One job per account at a time: while it waits or runs, asking again adds nothing. */
export async function queueRangeRead(adAccountId: string, since: string): Promise<void> {
  const data: AdsRangeJob = { adAccountId, since };
  await getAdsQueue().add(ADS_JOB.readRange, data, {
    jobId: `range-${adAccountId}`,
    // A failed job that stays would block its id for good.
    removeOnFail: true,
  });
}

export async function closeAdsQueue() {
  await queue?.close();
  queue = undefined;
}
