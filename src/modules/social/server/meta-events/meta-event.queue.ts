import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const META_EVENT_QUEUE_NAME = 'social-meta-events-queue';

export const META_EVENT_JOB = {
  /** Work through the saved webhook events (queued by the webhook, and by a scheduler). */
  process: 'metaEvents.process',
  /** Delete old events (scheduler). */
  cleanup: 'metaEvents.cleanup',
  /** Read the lead forms for leads whose webhook never arrived (scheduler). */
  leadCatchUp: 'leads.catchUp',
} as const;

let queue: Queue | undefined;

export function getMetaEventQueue() {
  if (!queue) {
    queue = new Queue(META_EVENT_QUEUE_NAME, {
      connection: createQueueConnection(),
      // No retries: a scheduler runs each job again, and it picks up what is still open.
      defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 },
    });
  }
  return queue;
}

/** Never throws: without Redis the scheduler picks the events up later. */
export async function queueMetaEvents(): Promise<void> {
  try {
    await getMetaEventQueue().add(META_EVENT_JOB.process, {});
  } catch (error) {
    console.error('[meta-events] could not queue processing', error);
  }
}

export async function closeMetaEventQueue() {
  await queue?.close();
  queue = undefined;
}
