import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import {
  closeInboxQueue,
  INBOX_JOB,
  INBOX_QUEUE_NAME,
  type InboxAutoReplyJob,
  type InboxEchoJob,
} from './inbox-auto.queue';
import { inboxAutoService } from './inbox-auto.service';

function processJob(job: Job) {
  switch (job.name) {
    case INBOX_JOB.autoReply:
      return inboxAutoService.run(job.data as InboxAutoReplyJob, {
        lastAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
      });
    case INBOX_JOB.echo:
      return inboxAutoService.recordEcho(job.data as InboxEchoJob);
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startInboxWorker(): Promise<{ close(): Promise<void> }> {
  const worker = new Worker(INBOX_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    // One at a time keeps the order inside a chat; an AI answer takes a few seconds.
    concurrency: 1,
  });
  worker.on('completed', (job, result) =>
    console.log(`[inbox-worker] ${job.name} ${job.id}: ${String(result)}`)
  );
  worker.on('failed', (job, error) =>
    console.error(`[inbox-worker] ${job?.name} ${job?.id} failed: ${error.message}`)
  );
  worker.on('error', (error) => console.error('[inbox-worker] error', error));

  return {
    async close() {
      await worker.close();
      await closeInboxQueue();
    },
  };
}
