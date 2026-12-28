import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { catchUpLeads } from '../leads/lead-catchup';
import {
  closeMetaEventQueue,
  getMetaEventQueue,
  META_EVENT_JOB,
  META_EVENT_QUEUE_NAME,
} from './meta-event.queue';
import { metaEventService } from './meta-event.service';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const SCHEDULE: Record<string, number> = {
  [META_EVENT_JOB.process]: 5 * MINUTE_MS,
  [META_EVENT_JOB.cleanup]: 24 * HOUR_MS,
  [META_EVENT_JOB.leadCatchUp]: 6 * HOUR_MS,
};

let processing: Promise<unknown> = Promise.resolve();

/** One run at a time, so two events of the same kind cannot both send the first notification. */
function processInOrder() {
  const run = processing.then(() => metaEventService.process());
  processing = run.catch(() => undefined);
  return run;
}

function processJob(job: Job): Promise<unknown> {
  switch (job.name) {
    case META_EVENT_JOB.process:
      return processInOrder();
    case META_EVENT_JOB.cleanup:
      return metaEventService.cleanup();
    case META_EVENT_JOB.leadCatchUp:
      return catchUpLeads();
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startMetaEventWorker(): Promise<{ close(): Promise<void> }> {
  for (const [name, every] of Object.entries(SCHEDULE)) {
    await getMetaEventQueue().upsertJobScheduler(name, { every }, { name });
  }

  const worker = new Worker(META_EVENT_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    // The lead catch-up can take minutes and must not hold up the events.
    concurrency: 3,
  });
  worker.on('failed', (job, error) =>
    console.error(`[meta-event-worker] ${job?.name} failed: ${error.message}`)
  );
  worker.on('error', (error) => console.error('[meta-event-worker] error', error));

  return {
    async close() {
      await worker.close();
      await closeMetaEventQueue();
    },
  };
}
