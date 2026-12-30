import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const WHATSAPP_CALL_QUEUE_NAME = 'social-whatsapp-calls-queue';

export const WHATSAPP_CALL_JOB = {
  /** End calls that nobody is in any more (scheduler). */
  sweep: 'calls.sweep',
  /** Copy recordings and transcripts from Meta (scheduler). */
  fetch: 'calls.fetch',
  /** Remove old ones (scheduler). */
  cleanUp: 'calls.clean-up',
} as const;

let queue: Queue | undefined;

export function getWhatsAppCallQueue() {
  if (!queue) {
    queue = new Queue(WHATSAPP_CALL_QUEUE_NAME, {
      connection: createQueueConnection(),
      // No retries: the scheduler runs it again.
      defaultJobOptions: { removeOnComplete: true, removeOnFail: 50 },
    });
  }
  return queue;
}

export async function closeWhatsAppCallQueue() {
  await queue?.close();
  queue = undefined;
}
