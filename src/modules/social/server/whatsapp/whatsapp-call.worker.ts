import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { sweepCalls } from './whatsapp-call.jobs';
import {
  closeWhatsAppCallQueue,
  getWhatsAppCallQueue,
  WHATSAPP_CALL_JOB,
  WHATSAPP_CALL_QUEUE_NAME,
} from './whatsapp-call.queue';

const SWEEP_EVERY_MS = 30 * 1000;

async function processJob(job: Job): Promise<unknown> {
  if (job.name !== WHATSAPP_CALL_JOB.sweep) throw new Error(`Unknown job "${job.name}"`);
  const result = await sweepCalls();
  if (result.released + result.missed + result.ended > 0) {
    console.log(`[wa-call-worker] ${JSON.stringify(result)}`);
  }
  return result;
}

export async function startWhatsAppCallWorker(): Promise<{ close(): Promise<void> }> {
  await getWhatsAppCallQueue().upsertJobScheduler(
    WHATSAPP_CALL_JOB.sweep,
    { every: SWEEP_EVERY_MS },
    { name: WHATSAPP_CALL_JOB.sweep }
  );
  const worker = new Worker(WHATSAPP_CALL_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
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
