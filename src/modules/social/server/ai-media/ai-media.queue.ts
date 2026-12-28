import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const AI_MEDIA_QUEUE_NAME = 'social-ai-media-queue';
export const AI_MEDIA_JOB = 'ai-media.run';

export interface AiMediaJobData {
  jobId: string;
}

let queue: Queue | undefined;

/** One attempt only: a second try could be charged a second time. */
export function getAiMediaQueue() {
  queue ??= new Queue(AI_MEDIA_QUEUE_NAME, {
    connection: createQueueConnection(),
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true },
  });
  return queue;
}

export function enqueueAiMedia(jobId: string) {
  return getAiMediaQueue().add(AI_MEDIA_JOB, { jobId } satisfies AiMediaJobData, { jobId });
}

export async function closeAiMediaQueue() {
  await queue?.close();
  queue = undefined;
}
