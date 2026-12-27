import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const PODOCRM_PING_QUEUE_NAME = 'social-podocrm-ping-queue';

let queue: Queue | undefined;

export function getPodoCrmPingQueue(): Queue {
  queue ??= new Queue(PODOCRM_PING_QUEUE_NAME, {
    connection: createQueueConnection(),
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: 50,
    },
  });
  return queue;
}

export async function closePodoCrmPingQueue(): Promise<void> {
  await queue?.close();
  queue = undefined;
}
