import 'server-only';
import { Worker, type Job } from 'bullmq';
import { prisma } from '@/shared/lib/prisma';
import { createQueueConnection } from '@/shared/lib/queue';
import { purgeSaved, WaitUntilError } from '../saved-answers/saved-answer';
import { isStopping, setStopping, StoppedError } from '../saved-answers/stop';
import { RUNNING_ACCOUNT_STATUS } from './ads-coverage';
import { AdsAuthError } from './ads-graph';
import {
  accountToken,
  markRefreshNeeded,
  noteNumbersRead,
  syncAccountNumbers,
  syncAccountStructure,
  syncNumbersBack,
  type SyncAccount,
} from './ads-sync';
import { ADS_JOB, ADS_QUEUE_NAME, closeAdsQueue, getAdsQueue, type AdsRangeJob } from './ads.queue';

// 2 hours for structure (campaigns/adsets/ads)
const SYNC_STRUCTURE_EVERY_MS = 2 * 60 * 60 * 1000;
// 1 hour for the numbers of the last days
const SYNC_INSIGHTS_EVERY_MS = 1 * 60 * 60 * 1000;
const CONCURRENCY = 2;

const ACCOUNT_FIELDS = {
  id: true,
  organizationId: true,
  externalId: true,
  timezoneName: true,
  refreshNeeded: true,
  accessTokenEncrypted: true,
} as const;

type AccountRow = SyncAccount & { accessTokenEncrypted: string | null };

/** Per-account Meta token only, never META_SYSTEM_USER_TOKEN (multi-tenant safety). */
async function tokenOf(account: AccountRow): Promise<string | null> {
  const token = accountToken(account);
  if (token) return token;
  console.warn(`[ads-worker] Skipping ${account.externalId}: no Meta login that can be used`);
  if (!account.refreshNeeded) await markRefreshNeeded(account.id);
  return null;
}

function logStop(what: string, account: AccountRow, error: unknown): void {
  if (error instanceof WaitUntilError) {
    console.warn(
      `[ads-worker] Limit of ${account.externalId} until ${error.until.toISOString()} (${what})`
    );
  } else if (error instanceof AdsAuthError) {
    console.warn(`[ads-worker] Token invalid for ${account.externalId}; marked refreshNeeded`);
  } else {
    console.error(`[ads-worker] Failed to sync ${what} for ${account.externalId}`, error);
  }
}

/** One account after the other. What goes wrong with one, a limit included, stops no other. */
async function forEveryAccount(
  what: string,
  run: (account: AccountRow, token: string) => Promise<unknown>
): Promise<void> {
  const accounts = await prisma.adAccount.findMany({
    where: { status: { in: RUNNING_ACCOUNT_STATUS } },
    select: ACCOUNT_FIELDS,
  });
  for (const account of accounts) {
    if (isStopping()) return;
    try {
      const token = await tokenOf(account);
      const error = token && (await run(account, token));
      if (error) logStop(what, account, error);
    } catch (error) {
      logStop(what, account, error);
    }
  }
}

export async function syncStructure(): Promise<void> {
  console.log('[ads-worker] Syncing ad structure (campaigns, ad sets, ads)...');
  await forEveryAccount(
    'structure',
    async (account, token) => (await syncAccountStructure(account, token)).error
  );
}

export async function syncInsights(): Promise<void> {
  console.log('[ads-worker] Syncing ad insights...');
  await forEveryAccount('insights', syncAccountNumbers);
  await purgeSaved();
}

/** Somebody opened days that are older than the saved ones. */
export async function readOlderDays({ adAccountId, since }: AdsRangeJob): Promise<void> {
  const account = await prisma.adAccount.findUnique({
    where: { id: adAccountId },
    select: ACCOUNT_FIELDS,
  });
  const token = account && (await tokenOf(account));
  if (!token) return;
  const error = await syncNumbersBack(account, token, since);
  // Failed, so the queue gives this job to the next worker. The hourly jobs start there anyway.
  if (error instanceof StoppedError) throw error;
  if (error) logStop('older days', account, error);
  await noteNumbersRead(account);
}

function processJob(job: Job) {
  switch (job.name) {
    case ADS_JOB.syncStructure:
      return syncStructure();
    case ADS_JOB.syncInsights:
      return syncInsights();
    case ADS_JOB.readRange:
      return readOlderDays(job.data as AdsRangeJob);
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startAdsWorker(): Promise<{ close(): Promise<void> }> {
  setStopping(false);
  const queue = getAdsQueue();
  await queue.upsertJobScheduler(
    ADS_JOB.syncStructure,
    { every: SYNC_STRUCTURE_EVERY_MS },
    { name: ADS_JOB.syncStructure }
  );
  await queue.upsertJobScheduler(
    ADS_JOB.syncInsights,
    { every: SYNC_INSIGHTS_EVERY_MS },
    { name: ADS_JOB.syncInsights }
  );
  // A new version may keep more than the last one did: read once now, not at the next full hour.
  for (const name of [ADS_JOB.syncStructure, ADS_JOB.syncInsights]) {
    await queue.add(name, {}, { jobId: `boot-${name}`, removeOnFail: true });
  }

  const worker = new Worker(ADS_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    concurrency: CONCURRENCY,
  });

  worker.on('completed', (job) => {
    console.log(`[ads-worker] ${job.name} ${job.id} completed`);
  });
  worker.on('failed', (job, error) => {
    console.error(`[ads-worker] ${job?.name} ${job?.id} failed: ${error.message}`);
  });
  worker.on('error', (error) => {
    console.error('[ads-worker] error', error);
  });

  return {
    async close() {
      // Before the wait for the running jobs: pm2 gives the worker 15 seconds.
      setStopping(true);
      await worker.close();
      await closeAdsQueue();
    },
  };
}
