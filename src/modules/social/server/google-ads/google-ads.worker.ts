import 'server-only';
import { Worker, type Job } from 'bullmq';
import { prisma } from '@/shared/lib/prisma';
import { createQueueConnection } from '@/shared/lib/queue';
import { readSaved, type SavedAnswer } from '../saved-answers/saved-answer';
import { isStopping, setStopping } from '../saved-answers/stop';
import { findSyncAccount, isClearRefusal } from './google-ads-client';
import { backgroundMustStop } from './google-ads-limits';
import {
  dayEndedSince,
  hasRecentSpend,
  numbersRef,
  syncGoogleAccount,
  wasRefused,
  type GoogleNumbers,
} from './google-ads-sync';
import {
  closeGoogleAdsQueue,
  getGoogleAdsQueue,
  GOOGLE_ADS_JOB,
  GOOGLE_ADS_QUEUE_NAME,
} from './google-ads.queue';

const SYNC_EVERY_MS = 3 * 60 * 60 * 1000;
/** A restart of the worker, or a Refresh just before, is not a reason to read again. */
const READ_LATELY_MS = 2 * 60 * 60 * 1000;
/** Reports and pages do without numbers that are older. */
const OLD_NUMBERS_MS = 36 * 60 * 60 * 1000;

interface DueAccount {
  id: string;
  organizationId: string;
  status: string;
  timeZone: string;
  connection: { lastSyncedAt: Date | null };
}

/** Accounts with spend every time. Quiet, closed and refused ones once a day, after a day has ended. */
async function isDue(account: DueAccount, saved: SavedAnswer<GoogleNumbers>): Promise<boolean> {
  const now = new Date();
  if (saved.attemptAt && +now - +saved.attemptAt < READ_LATELY_MS) return false;
  // Google refuses closed accounts: the last try counts, good or bad.
  if (dayEndedSince(saved.attemptAt, account.timeZone, now)) return true;
  if (account.status !== 'ENABLED') return false;
  if (!dayEndedSince(saved.readAt, account.timeZone, now)) {
    return hasRecentSpend(account.id, account.timeZone);
  }
  // Tried since the day ended, without numbers.
  if (!wasRefused(saved, account.connection)) return true;
  // Failed calls count too, so one try a day is enough where Google said no, or where nothing helped
  // for long. Something short, like a broken connection, must not cost the numbers of a day.
  const lasting = !saved.readAt || +now - +saved.readAt > OLD_NUMBERS_MS;
  return !lasting && !isClearRefusal(saved.error);
}

/**
 * Reads every account that is due, as long as the daily limit allows. Accounts of a client first: a
 * large manager account can bring more accounts than a day has room for. Then the oldest numbers.
 */
export async function syncGoogleAds(): Promise<{ read: number; stopped: boolean }> {
  const accounts = await prisma.socialGoogleAdsAccount.findMany({
    select: {
      id: true,
      organizationId: true,
      status: true,
      timeZone: true,
      customerId: true,
      connection: { select: { lastSyncedAt: true } },
    },
  });
  const waiting = [];
  for (const account of accounts) {
    waiting.push({ account, saved: await readSaved<GoogleNumbers>(numbersRef(account)) });
  }
  waiting.sort(
    (a, b) =>
      Number(Boolean(b.account.customerId)) - Number(Boolean(a.account.customerId)) ||
      Number(a.saved.readAt ?? 0) - Number(b.saved.readAt ?? 0)
  );

  let read = 0;
  for (const { account, saved } of waiting) {
    if (isStopping()) return { read, stopped: true };
    if (!(await isDue(account, saved))) continue;
    if (await backgroundMustStop()) {
      console.warn('[google-ads-worker] stopped: the daily limit of Google is near or reached');
      return { read, stopped: true };
    }
    // Loaded now: the login can have a new token since the last account, or be gone.
    const row = await findSyncAccount(account.id);
    if (!row) continue;
    const { error, ran } = await syncGoogleAccount(row);
    if (ran) read += 1;
    if (error) {
      const reason = error instanceof Error ? error.message : 'unknown';
      console.warn(`[google-ads-worker] account ${account.id} was not read: ${reason}`);
    }
  }
  return { read, stopped: false };
}

async function processJob(job: Job) {
  if (job.name !== GOOGLE_ADS_JOB.sync) throw new Error(`Unknown job "${job.name}"`);
  await syncGoogleAds();
}

export async function startGoogleAdsWorker(): Promise<{ close(): Promise<void> }> {
  setStopping(false);
  const queue = getGoogleAdsQueue();
  await queue.upsertJobScheduler(
    GOOGLE_ADS_JOB.sync,
    { every: SYNC_EVERY_MS },
    { name: GOOGLE_ADS_JOB.sync }
  );
  // The first read after a release must not wait for the next 3 hours.
  await queue.add(GOOGLE_ADS_JOB.sync, {}, { jobId: 'boot', removeOnFail: true });

  const worker = new Worker(GOOGLE_ADS_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    concurrency: 1,
  });
  worker.on('completed', (job) => {
    console.log(`[google-ads-worker] ${job.name} ${job.id} completed`);
  });
  worker.on('failed', (job, error) => {
    console.error(`[google-ads-worker] ${job?.name} ${job?.id} failed: ${error.message}`);
  });
  worker.on('error', (error) => {
    console.error('[google-ads-worker] error', error);
  });

  return {
    async close() {
      setStopping(true);
      await worker.close();
      await closeGoogleAdsQueue();
    },
  };
}
