import 'server-only';
import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const OPS_PORTAL_QUEUE_NAME = 'social-ops-portal';
// 12 attempts, doubling from 45s: the last one is about 25 hours after the first.
export const OPS_PORTAL_JOB_ATTEMPTS = 12;
export const OPS_PORTAL_BACKOFF_MS = 45 * 1000;

export interface DeliverPortalEventJobData {
  organizationId: string;
  eventId: string;
  /** Exact JSON sent on every attempt; the signature is made fresh each time. */
  body: string;
}

const globalForQueue = globalThis as unknown as { socialOpsPortalQueue?: Queue };

export function getOpsPortalQueue(): Queue {
  globalForQueue.socialOpsPortalQueue ??= new Queue(OPS_PORTAL_QUEUE_NAME, {
    connection: createQueueConnection(),
    defaultJobOptions: {
      attempts: OPS_PORTAL_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: OPS_PORTAL_BACKOFF_MS },
      removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
      // Failed events stay around to be inspected and retried by hand.
      removeOnFail: { age: 30 * 24 * 60 * 60 },
    },
  });
  return globalForQueue.socialOpsPortalQueue;
}

export async function closeOpsPortalQueue(): Promise<void> {
  await globalForQueue.socialOpsPortalQueue?.close();
  globalForQueue.socialOpsPortalQueue = undefined;
}

export const opsPortalQueue = {
  async deliver(data: DeliverPortalEventJobData): Promise<void> {
    await getOpsPortalQueue().add('deliver-event', data, { jobId: `opsevent_${data.eventId}` });
  },
};
