import 'server-only';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { Worker } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import {
  closeFilesBackupQueue,
  FILES_BACKUP_JOB,
  FILES_BACKUP_QUEUE_NAME,
  getFilesBackupQueue,
} from './files-backup.queue';

/** 21:00 UTC is 2:30 at night in India. */
const NIGHTLY_PATTERN = '0 21 * * *';
const MAX_RUN_MS = 60 * 60 * 1000;

/** Runs the script, slower than everything else on the server. Answers with its last line. */
export function copyUploads(
  script = path.join(process.cwd(), 'scripts/backup-uploads.sh')
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'nice',
      ['-n', '19', 'bash', script],
      { timeout: MAX_RUN_MS },
      (error, stdout, stderr) => {
        const said = (error ? stderr || error.message : stdout).trim().split('\n').at(-1) ?? '';
        if (error) reject(new Error(said));
        else resolve(said);
      }
    );
  });
}

/** Every night a copy of the uploaded files, see docs/ops-runbook.md. */
export async function startFilesBackupWorker(): Promise<{ close(): Promise<void> }> {
  const queue = getFilesBackupQueue();
  await queue.upsertJobScheduler(
    FILES_BACKUP_JOB,
    { pattern: NIGHTLY_PATTERN, tz: 'UTC' },
    { name: FILES_BACKUP_JOB }
  );
  // Until there is a first copy nothing is safe, so that one does not wait for the night.
  const before = await queue.getJobCounts('completed', 'failed', 'waiting', 'active');
  if (Object.values(before).every((count) => count === 0)) {
    // The fixed id keeps a restart from adding a second one while this one waits for another try.
    await queue.add(FILES_BACKUP_JOB, {}, { jobId: 'first-copy' });
  }

  const worker = new Worker(FILES_BACKUP_QUEUE_NAME, () => copyUploads(), {
    connection: createQueueConnection(),
    concurrency: 1,
  });
  worker.on('completed', (_job, text) => console.log(`[files-backup] ${text}`));
  worker.on('failed', (_job, error) => console.error(`[files-backup] ${error.message}`));
  worker.on('error', (error) => console.error('[files-backup] error', error));

  return {
    async close() {
      await worker.close();
      await closeFilesBackupQueue();
    },
  };
}
