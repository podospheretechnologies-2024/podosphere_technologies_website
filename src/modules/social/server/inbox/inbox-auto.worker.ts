import 'server-only';
import { DelayedError, Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import {
  closeInboxQueue,
  INBOX_JOB,
  INBOX_QUEUE_NAME,
  type InboxAutoReplyJob,
  type InboxEchoJob,
} from './inbox-auto.queue';
import { inboxAutoService } from './inbox-auto.service';

const CONCURRENCY = 5;
/** When a comment that waits for the limit is tried again; spread, so they don't all come at once. */
const HOLD_MS = 15 * 60 * 1000;
const HOLD_SPREAD_MS = 5 * 60 * 1000;

/** The last job of each chat. One chat's messages are handled in order; other chats don't wait. */
const chats = new Map<string, Promise<unknown>>();

function inChatOrder<T>(chat: string, work: () => Promise<T>): Promise<T> {
  const before = chats.get(chat) ?? Promise.resolve();
  const result = before.then(work, work);
  const settled = result.catch(() => undefined);
  chats.set(chat, settled);
  void settled.then(() => {
    if (chats.get(chat) === settled) chats.delete(chat);
  });
  return result;
}

async function autoReply(job: Job<InboxAutoReplyJob>, token?: string) {
  const result = await inChatOrder(job.data.threadId, () =>
    inboxAutoService.run(job.data, {
      lastAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
    })
  );
  if (typeof result === 'string') return result;
  await job.updateData({ ...job.data, heldForRule: result.waitingForRule });
  const wait = HOLD_MS + Math.round(Math.random() * HOLD_SPREAD_MS);
  await job.moveToDelayed(Date.now() + wait, token);
  throw new DelayedError();
}

function processJob(job: Job, token?: string) {
  switch (job.name) {
    case INBOX_JOB.autoReply:
      return autoReply(job, token);
    case INBOX_JOB.echo:
      return inboxAutoService.recordEcho(job.data as InboxEchoJob);
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startInboxWorker(): Promise<{ close(): Promise<void> }> {
  const worker = new Worker(INBOX_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    // An AI answer can be slow and must not hold up the other clients.
    concurrency: CONCURRENCY,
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
