import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const FILES_BACKUP_QUEUE_NAME = 'platform-files-backup';
export const FILES_BACKUP_JOB = 'files.backup';

let queue: Queue | undefined;

export function getFilesBackupQueue(): Queue {
  queue ??= new Queue(FILES_BACKUP_QUEUE_NAME, {
    connection: createQueueConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'fixed', delay: 30 * 60 * 1000 },
      removeOnComplete: 14,
      removeOnFail: 14,
    },
  });
  return queue;
}

export async function closeFilesBackupQueue(): Promise<void> {
  await queue?.close();
  queue = undefined;
}

export interface FilesBackupState {
  /** When the last copy was finished, and what the script said about it. */
  lastCopy: { at: Date; text: string } | null;
  /** Why the newest run failed, when no copy came after it. */
  problem: string | null;
}

/** What the platform admin sees about the nightly copy. */
export async function getFilesBackupState(): Promise<FilesBackupState> {
  const [[done], [failed]] = await Promise.all([
    getFilesBackupQueue().getJobs(['completed'], 0, 0),
    getFilesBackupQueue().getJobs(['failed'], 0, 0),
  ]);
  const doneAt = done?.finishedOn ?? 0;
  return {
    lastCopy: doneAt ? { at: new Date(doneAt), text: String(done?.returnvalue ?? '') } : null,
    problem: failed && (failed.finishedOn ?? 0) > doneAt ? failed.failedReason : null,
  };
}
