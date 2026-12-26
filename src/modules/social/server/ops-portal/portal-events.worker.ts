import 'server-only';
import { Worker } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { deliverPortalEvent } from './portal-events.delivery';
import {
  closeOpsPortalQueue,
  OPS_PORTAL_QUEUE_NAME,
  type DeliverPortalEventJobData,
} from './portal-events.queue';

// Runs in the worker process (`pnpm worker`), never inside Next.js.
export async function startOpsPortalWorker(): Promise<{ close(): Promise<void> }> {
  const worker = new Worker(
    OPS_PORTAL_QUEUE_NAME,
    (job) => deliverPortalEvent(job.data as DeliverPortalEventJobData),
    { connection: createQueueConnection(), concurrency: 3 }
  );
  worker.on('failed', (job, error) => {
    console.error(`[ops-portal] ${job?.name} ${job?.id} failed: ${error.message}`);
  });
  worker.on('error', (error) => {
    console.error('[ops-portal] worker error', error);
  });

  return {
    async close() {
      await worker.close();
      await closeOpsPortalQueue();
    },
  };
}
