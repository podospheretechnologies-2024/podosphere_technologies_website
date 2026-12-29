import { Queue } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';

export const GROWTH_QUEUE_NAME = 'social-growth-queue';

export const GROWTH_JOB = {
  /** Every connected Shopify store (scheduler). */
  syncAllStores: 'growth.shopify.syncAll',
  /** One store right after connecting / "Sync now". data: { storeId } */
  syncStore: 'growth.shopify.syncStore',
  /** Post stage → tasks for every client with posts (scheduler). */
  contentTasks: 'growth.content.tasks',
  /** Daily AI insights + tasks for every client with a store or ad account (scheduler). */
  dailyInsights: 'growth.insights.daily',
  /** Every GA4 property assigned to a client (scheduler). */
  syncAllGa4: 'growth.ga4.syncAll',
  /** One GA4 property right after assigning it. data: { propertyRowId } */
  syncGa4Property: 'growth.ga4.syncProperty',
  /** Calendar drafts from the content sheet of every client that has it switched on (scheduler). */
  sheetDrafts: 'growth.contentSheet.drafts',
  /** Missing daily and weekly report drafts of every client that has them switched on (scheduler). */
  periodReports: 'growth.reports.period',
  /** Orders of every connected store matched to posts (scheduler). */
  syncAllPostSales: 'growth.postSales.syncAll',
  /** The same for one store that was not finished. data: { storeId } */
  syncPostSales: 'growth.postSales.syncStore',
} as const;

let queue: Queue | undefined;

export function getGrowthQueue() {
  if (!queue) {
    queue = new Queue(GROWTH_QUEUE_NAME, {
      connection: createQueueConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: 100,
      },
    });
  }
  return queue;
}

export async function enqueueStoreSync(storeId: string) {
  await getGrowthQueue().add(GROWTH_JOB.syncStore, { storeId }, { jobId: `shopify-sync-${storeId}-${Date.now()}` });
}

export async function enqueueGa4Sync(propertyRowId: string) {
  await getGrowthQueue().add(GROWTH_JOB.syncGa4Property, { propertyRowId }, { jobId: `ga4-sync-${propertyRowId}-${Date.now()}` });
}

export async function enqueuePostSalesSync(storeId: string) {
  await getGrowthQueue().add(GROWTH_JOB.syncPostSales, { storeId }, { jobId: `post-sales-${storeId}-${Date.now()}` });
}

export async function closeGrowthQueue() {
  await queue?.close();
  queue = undefined;
}
