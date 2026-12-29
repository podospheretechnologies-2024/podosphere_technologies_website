import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import type { InboxMediaItem } from '../../types/inbox';

export const INBOX_QUEUE_NAME = 'social-inbox-queue';

export const INBOX_JOB = {
  /** Answer one incoming message by the client's rules. */
  autoReply: 'inbox.autoReply',
  /** A message our own account sent: find out whether a person wrote it in Meta's app. */
  echo: 'inbox.echo',
} as const;

export const INBOX_AUTO_ATTEMPTS = 3;

export interface InboxAutoReplyJob {
  organizationId: string;
  customerId: string;
  threadId: string;
  messageId: string;
  /** Set once a limit made this comment wait: only this rule may still answer it, for up to a week. */
  heldForRule?: string;
}

export interface InboxEchoJob {
  organizationId: string;
  customerId: string;
  platform: string;
  contactExternalId: string;
  messageExternalId: string;
  body: string;
  /** Missing on jobs from before these were kept. */
  preview?: string;
  media?: InboxMediaItem[];
  /** When Meta says it was sent (ms). */
  sentAt: number;
}

/** Our own send may still be saving its id when Meta reports it back. */
const ECHO_DELAY_MS = 20_000;

let queue: Queue | undefined;

export function getInboxQueue() {
  if (!queue) {
    queue = new Queue(INBOX_QUEUE_NAME, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        attempts: INBOX_AUTO_ATTEMPTS,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    });
  }
  return queue;
}

export async function addAutoReplyJob(job: InboxAutoReplyJob): Promise<void> {
  await getInboxQueue().add(INBOX_JOB.autoReply, job, { jobId: `auto-${job.messageId}` });
}

export async function addEchoJob(job: InboxEchoJob): Promise<void> {
  await getInboxQueue().add(INBOX_JOB.echo, job, { delay: ECHO_DELAY_MS });
}

export async function closeInboxQueue() {
  await queue?.close();
  queue = undefined;
}
