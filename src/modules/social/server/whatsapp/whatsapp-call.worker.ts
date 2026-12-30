import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { fetchCallFiles } from './whatsapp-call.fetch';
import { cleanUpCallFiles, sweepCalls } from './whatsapp-call.jobs';
import {
  closeWhatsAppCallQueue,
  getWhatsAppCallQueue,
  WHATSAPP_CALL_JOB,
  WHATSAPP_CALL_QUEUE_NAME,
} from './whatsapp-call.queue';

const EVERY_MS = {
  [WHATSAPP_CALL_JOB.sweep]: 30 * 1000,
  [WHATSAPP_CALL_JOB.fetch]: 60 * 1000,
  [WHATSAPP_CALL_JOB.cleanUp]: 24 * 60 * 60 * 1000,
};

const WORK: Record<string, () => Promise<Record<string, number>>> = {
  [WHATSAPP_CALL_JOB.sweep]: () => sweepCalls(),
  [WHATSAPP_CALL_JOB.fetch]: () => fetchCallFiles(),
  [WHATSAPP_CALL_JOB.cleanUp]: () => cleanUpCallFiles(),
};

async function processJob(job: Job): Promise<unknown> {
  const work = WORK[job.name];
  if (!work) throw new Error(`Unknown job "${job.name}"`);
  const result = await work();
  if (Object.values(result).some((count) => count > 0)) {
    console.log(`[wa-call-worker] ${job.name} ${JSON.stringify(result)}`);
  }
  return result;
}

export async function startWhatsAppCallWorker(): Promise<{ close(): Promise<void> }> {
  for (const [name, every] of Object.entries(EVERY_MS)) {
    await getWhatsAppCallQueue().upsertJobScheduler(name, { every }, { name });
  }
  const worker = new Worker(WHATSAPP_CALL_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    // A long download must not hold up the end of a call.
    concurrency: 3,
  });
  worker.on('failed', (job, error) =>
    console.error(`[wa-call-worker] ${job?.name} failed: ${error.message}`)
  );
  worker.on('error', (error) => console.error('[wa-call-worker] error', error));

  return {
    async close() {
      await worker.close();
      await closeWhatsAppCallQueue();
    },
  };
}
