import 'server-only';
import { Worker } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import {
  closePodoCrmPingQueue,
  getPodoCrmPingQueue,
  PODOCRM_PING_QUEUE_NAME,
} from './podocrm-ping.queue';
import { podoCrmWhatsAppSyncService } from './podocrm-whatsapp-sync.service';

const JOB_PING_ALL = 'podocrm.ping.daily';
const PING_EVERY_MS = 24 * 60 * 60 * 1000;

/** Daily PodoCRM keep-alive ping so `lastPingAt` reflects the link's real health (PS-27b). */
export async function startPodoCrmPingWorker(): Promise<{ close(): Promise<void> }> {
  await getPodoCrmPingQueue().upsertJobScheduler(JOB_PING_ALL, { every: PING_EVERY_MS }, { name: JOB_PING_ALL });

  const worker = new Worker(PODOCRM_PING_QUEUE_NAME, () => podoCrmWhatsAppSyncService.pingAll(), {
    connection: createQueueConnection(),
    concurrency: 1,
  });
  worker.on('failed', (job, error) => console.error(`[podocrm-ping-worker] ${job?.name} failed: ${error.message}`));
  worker.on('error', (error) => console.error('[podocrm-ping-worker] error', error));

  return {
    async close() {
      await worker.close();
      await closePodoCrmPingQueue();
    },
  };
}
