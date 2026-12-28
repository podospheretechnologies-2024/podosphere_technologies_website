import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import { getAdsQueue, closeAdsQueue, ADS_JOB, ADS_QUEUE_NAME } from './ads.queue';
import { prisma } from '@/shared/lib/prisma';
import { decrypt } from '@/shared/lib/crypto';
import {
  GraphApiError,
  graphGetAll,
  type GraphConfig,
} from '../integrations/providers/meta/graph-client';
import { softParseGraphList } from '../integrations/providers/meta/graph-soft-parse';
import {
  adCampaignNodeSchema,
  adInsightRowSchema,
  adNodeSchema,
  adSetNodeSchema,
  type AdSetNode,
} from './ads.graph.schema';
import { getServerEnv } from '@/shared/lib/env';
import { RUNNING_ACCOUNT_STATUS } from './ads-coverage';
import {
  ECOMMERCE_BACKFILL_DAYS,
  ECOMMERCE_BACKFILL_KIND,
  INSIGHTS_SYNC_KIND,
} from './ads-sync-kinds';
import { ecommerceFromInsight } from './ads-ecommerce';

// 2 hours for structure (campaigns/adsets/ads)
const SYNC_STRUCTURE_EVERY_MS = 2 * 60 * 60 * 1000;
// 1 hour for today's insights
const SYNC_INSIGHTS_EVERY_MS = 1 * 60 * 60 * 1000;
const CONCURRENCY = 2;
const STRUCTURE_PAGE_LIMIT = 100;

type AdAccountRow = {
  id: string;
  externalId: string;
  accessTokenEncrypted: string | null;
  refreshNeeded: boolean;
  timezoneName?: string;
};

/**
 * Calendar date in the ad account's IANA timezone, stored as UTC midnight
 * (DATE column = account-local day, not server-local midnight).
 */
function accountDateOnly(ianaTimezone: string | null | undefined, now = new Date()): Date {
  const tz = ianaTimezone && ianaTimezone.trim() ? ianaTimezone.trim() : 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = Number(parts.find((p) => p.type === 'year')?.value);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    if (!year || !month || !day) throw new Error('incomplete date parts');
    return new Date(Date.UTC(year, month - 1, day));
  } catch {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}

/** Rethrow rate limits so BullMQ exponential backoff retries the job. One busy account doesn't stop the others. */
function rethrowIfRetryable(error: unknown): void {
  if (error instanceof GraphApiError && error.isRateLimitError && !error.isAccountLimitError) {
    throw error;
  }
}

function getGraphConfig(): GraphConfig {
  return {
    version: getServerEnv().META_GRAPH_VERSION,
    appSecret: getServerEnv().META_APP_SECRET,
  };
}

/**
 * Per-account Meta token only. Never falls back to META_SYSTEM_USER_TOKEN
 * (multi-tenant safety — refuse when missing).
 */
async function resolveAccountToken(account: AdAccountRow): Promise<string | null> {
  if (!account.accessTokenEncrypted) {
    console.warn(
      `[ads-worker] Skipping ${account.externalId}: no accessTokenEncrypted (set via sync or PUT /api/social/ads/accounts/{id}/token)`
    );
    if (!account.refreshNeeded) {
      await markRefreshNeeded(account.id);
    }
    return null;
  }

  try {
    return decrypt(account.accessTokenEncrypted);
  } catch {
    console.error(`[ads-worker] Skipping ${account.externalId}: stored token decrypt failed`);
    await markRefreshNeeded(account.id);
    return null;
  }
}

async function markRefreshNeeded(accountId: string): Promise<void> {
  const result = await prisma.adAccount.updateMany({
    where: { id: accountId, refreshNeeded: false },
    data: { refreshNeeded: true },
  });
  if (result.count === 0) return;

  const account = await prisma.adAccount.findUnique({
    where: { id: accountId },
    select: { organizationId: true, name: true, externalId: true },
  });
  if (!account) return;

  const { notificationService } = await import('../notifications/notification.service');
  void notificationService
    .tokenExpired(
      account.organizationId,
      account.name || account.externalId,
      '/dashboard/social/ads'
    )
    .catch((err) => console.error('[ads-worker] token_expired notify failed', err));
}

async function upsertEntity(input: {
  adAccountId: string;
  level: 'campaign' | 'adset' | 'ad';
  externalId: string;
  parentId?: string | null;
  name: string;
  status: string;
  objective?: string | null;
  dailyBudget?: string | number | null;
  /** Ad sets only; left out for campaigns and ads, and when Meta's answer could not be read. */
  learning?: LearningState;
}) {
  const learning = input.learning ?? {};
  await prisma.adEntity.upsert({
    where: {
      adAccountId_externalId: { adAccountId: input.adAccountId, externalId: input.externalId },
    },
    update: {
      level: input.level,
      parentId: input.parentId ?? null,
      name: input.name,
      status: input.status,
      objective: input.objective ?? null,
      dailyBudget: input.dailyBudget ?? null,
      ...learning,
    },
    create: {
      adAccountId: input.adAccountId,
      level: input.level,
      externalId: input.externalId,
      parentId: input.parentId ?? null,
      name: input.name,
      status: input.status,
      objective: input.objective ?? null,
      dailyBudget: input.dailyBudget ?? null,
      ...learning,
    },
  });
}

interface LearningState {
  learningStatus: string | null;
  learningSince: Date | null;
}

const LEARNING_STATUSES = new Set(['LEARNING', 'SUCCESS', 'FAIL']);

/** Unknown or missing learning info is stored as null, so an old "LEARNING" never sticks. */
function learningState(info: AdSetNode['learning_stage_info']): LearningState {
  const status = info?.status?.toUpperCase() ?? '';
  const seconds = Number(info?.last_sig_edit_ts);
  return {
    learningStatus: LEARNING_STATUSES.has(status) ? status : null,
    // Upper limit: a value in milliseconds would be a year MySQL refuses, failing the whole sync.
    learningSince: seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000) : null,
  };
}

const AD_SET_FIELDS = 'id,name,effective_status,campaign_id';

/** Graph "invalid parameter": the field itself is refused, not a passing failure. */
const INVALID_PARAMETER_CODE = 100;

/**
 * Ad sets with Meta's learning state; if that call fails, the plain ad sets. `keepLearning`: the
 * failure was a passing one, so the stored state stays instead of a LEARNING ad set looking ready.
 */
async function fetchAdSets(config: GraphConfig, externalId: string, token: string) {
  const load = (fields: string) =>
    graphGetAll(config, `${externalId}/adsets`, token, { fields, limit: STRUCTURE_PAGE_LIMIT });
  try {
    return { nodes: await load(`${AD_SET_FIELDS},learning_stage_info`), keepLearning: false };
  } catch (error) {
    if (!(error instanceof GraphApiError) || error.isAuthError || error.isRateLimitError) throw error;
    console.warn(`[ads-worker] No learning info for ${externalId}: ${error.message}`);
    return { nodes: await load(AD_SET_FIELDS), keepLearning: error.code !== INVALID_PARAMETER_CODE };
  }
}

export async function syncStructure() {
  console.log('[ads-worker] Syncing ad structure (campaigns, ad sets, ads)...');
  const accounts = await prisma.adAccount.findMany({
    where: { status: { in: RUNNING_ACCOUNT_STATUS } },
    select: {
      id: true,
      externalId: true,
      accessTokenEncrypted: true,
      refreshNeeded: true,
    },
  });
  const config = getGraphConfig();

  for (const account of accounts) {
    const token = await resolveAccountToken(account);
    if (!token) continue;

    try {
      const campaigns = softParseGraphList(
        adCampaignNodeSchema,
        await graphGetAll(config, `${account.externalId}/campaigns`, token, {
          fields: 'id,name,effective_status,objective,daily_budget',
          limit: STRUCTURE_PAGE_LIMIT,
        }),
        `ads.campaigns:${account.externalId}`
      );

      for (const camp of campaigns) {
        await upsertEntity({
          adAccountId: account.id,
          level: 'campaign',
          externalId: camp.id,
          name: camp.name ?? camp.id,
          status: camp.effective_status ?? 'UNKNOWN',
          objective: camp.objective ?? null,
          dailyBudget: camp.daily_budget ?? null,
        });
      }

      const { nodes: adSetNodes, keepLearning } = await fetchAdSets(config, account.externalId, token);
      const adSets = softParseGraphList(
        adSetNodeSchema,
        adSetNodes,
        `ads.adsets:${account.externalId}`
      );

      for (const adset of adSets) {
        await upsertEntity({
          adAccountId: account.id,
          level: 'adset',
          externalId: adset.id,
          parentId: adset.campaign_id ?? null,
          name: adset.name ?? adset.id,
          status: adset.effective_status ?? 'UNKNOWN',
          learning: keepLearning ? undefined : learningState(adset.learning_stage_info),
        });
      }

      const ads = softParseGraphList(
        adNodeSchema,
        await graphGetAll(config, `${account.externalId}/ads`, token, {
          fields: 'id,name,effective_status,adset_id,campaign_id',
          limit: STRUCTURE_PAGE_LIMIT,
        }),
        `ads.ads:${account.externalId}`
      );

      for (const ad of ads) {
        await upsertEntity({
          adAccountId: account.id,
          level: 'ad',
          externalId: ad.id,
          parentId: ad.adset_id ?? ad.campaign_id ?? null,
          name: ad.name ?? ad.id,
          status: ad.effective_status ?? 'UNKNOWN',
        });
      }

      if (account.refreshNeeded) {
        await prisma.adAccount.update({
          where: { id: account.id },
          data: { refreshNeeded: false },
        });
      }
    } catch (error) {
      rethrowIfRetryable(error);
      if (error instanceof GraphApiError && error.isAuthError) {
        console.warn(
          `[ads-worker] Token invalid for ${account.externalId}; marked refreshNeeded`
        );
        await markRefreshNeeded(account.id);
        continue;
      }
      console.error(`[ads-worker] Failed to sync structure for ${account.externalId}`, error);
    }
  }
}

const INSIGHT_LOOKBACK_DAYS = 14;
const INSIGHT_LEVELS = [
  { level: 'campaign', idField: 'campaign_id' },
  { level: 'adset', idField: 'adset_id' },
  { level: 'ad', idField: 'ad_id' },
] as const;

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseInsightDate(raw: string | undefined, fallback: Date): Date {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return new Date(`${raw}T00:00:00.000Z`);
  }
  return fallback;
}

async function upsertInsightDaily(input: {
  adAccountId: string;
  level: string;
  entityId: string;
  date: Date;
  spend: string | undefined;
  impressions: string | undefined;
  reach: string | undefined;
  clicks: string | undefined;
  leads: number;
  purchases: number;
  purchaseValue: number;
  addToCart: number;
  cpc: string | null;
  ctr: string | null;
  frequency: string | null;
}) {
  const impressions = BigInt(parseInt(input.impressions || '0', 10) || 0);
  const reach = BigInt(parseInt(input.reach || '0', 10) || 0);
  await prisma.adInsightDaily.upsert({
    where: {
      level_entityId_date: {
        level: input.level,
        entityId: input.entityId,
        date: input.date,
      },
    },
    update: {
      spend: input.spend,
      impressions,
      reach,
      clicks: parseInt(input.clicks || '0', 10) || 0,
      leads: input.leads,
      purchases: input.purchases,
      purchaseValue: input.purchaseValue.toFixed(2),
      addToCart: input.addToCart,
      cpc: input.cpc,
      ctr: input.ctr,
      frequency: input.frequency,
    },
    create: {
      adAccountId: input.adAccountId,
      level: input.level,
      entityId: input.entityId,
      date: input.date,
      spend: input.spend || '0',
      impressions,
      reach,
      clicks: parseInt(input.clicks || '0', 10) || 0,
      leads: input.leads,
      purchases: input.purchases,
      purchaseValue: input.purchaseValue.toFixed(2),
      addToCart: input.addToCart,
      cpc: input.cpc,
      ctr: input.ctr,
      frequency: input.frequency,
    },
  });
}

/**
 * Notes that all numbers of an account were read. `at` is before the read: later numbers are not
 * in it. `fromStart`: the read went back the full 90 days, so there is no hole from there on.
 */
async function markInsightsRead(
  account: { id: string; organizationId: string },
  at: Date,
  fromStart: boolean
) {
  const done = {
    lastRunAt: at,
    lastSuccessAt: at,
    ...(fromStart ? { backfillDoneAt: at } : {}),
  };
  await prisma.socialSyncState.upsert({
    where: { adAccountId_kind: { adAccountId: account.id, kind: INSIGHTS_SYNC_KIND } },
    update: done,
    create: {
      organizationId: account.organizationId,
      adAccountId: account.id,
      kind: INSIGHTS_SYNC_KIND,
      ...done,
    },
  });
}

/** Days to read again: the usual 14, or back to the last read when a login was broken for longer. */
export function insightsLookback(
  read: { lastSuccessAt: Date | null; backfillDoneAt: Date | null } | null,
  now: Date
): number {
  if (!read?.backfillDoneAt || !read.lastSuccessAt) return ECOMMERCE_BACKFILL_DAYS;
  const missed = Math.ceil((now.getTime() - read.lastSuccessAt.getTime()) / 86400000) + 1;
  return Math.min(Math.max(INSIGHT_LOOKBACK_DAYS, missed), ECOMMERCE_BACKFILL_DAYS);
}

/** Reads and saves the numbers of the last `days` days, `until` included, at every level. */
async function readInsights(
  config: GraphConfig,
  account: { id: string; externalId: string },
  token: string,
  until: Date,
  days: number
) {
  const since = new Date(until);
  since.setUTCDate(since.getUTCDate() - (days - 1));
  const timeRange = JSON.stringify({ since: ymd(since), until: ymd(until) });
  for (const { level, idField } of INSIGHT_LEVELS) {
    const insights = softParseGraphList(
      adInsightRowSchema,
      await graphGetAll(config, `${account.externalId}/insights`, token, {
        level,
        time_range: timeRange,
        time_increment: 1,
        fields: `${idField},date_start,spend,impressions,reach,clicks,cpc,ctr,frequency,actions,action_values`,
        limit: STRUCTURE_PAGE_LIMIT,
      }),
      `ads.insights:${account.externalId}:${level}`
    );

    for (const insight of insights) {
      const entityId =
        idField === 'campaign_id'
          ? insight.campaign_id
          : idField === 'adset_id'
            ? insight.adset_id
            : insight.ad_id;
      if (!entityId) continue;

      let leads = 0;
      if (insight.actions) {
        const leadAction = insight.actions.find((a) => a.action_type === 'lead');
        leads = leadAction ? parseInt(leadAction.value, 10) || 0 : 0;
      }

      await upsertInsightDaily({
        adAccountId: account.id,
        level,
        entityId,
        date: parseInsightDate(insight.date_start, until),
        spend: insight.spend,
        impressions: insight.impressions,
        reach: insight.reach,
        clicks: insight.clicks,
        leads,
        ...ecommerceFromInsight(insight),
        cpc: insight.cpc || null,
        ctr: insight.ctr || null,
        frequency: insight.frequency || null,
      });
    }
  }
}

export async function syncInsights() {
  console.log('[ads-worker] Syncing ad insights...');
  const accounts = await prisma.adAccount.findMany({
    where: { status: { in: RUNNING_ACCOUNT_STATUS } },
    select: {
      id: true,
      externalId: true,
      accessTokenEncrypted: true,
      refreshNeeded: true,
      timezoneName: true,
      organizationId: true,
    },
  });
  const config = getGraphConfig();

  for (const account of accounts) {
    const token = await resolveAccountToken(account);
    if (!token) continue;

    try {
      const startedAt = new Date();
      const until = accountDateOnly(account.timezoneName);
      // One-time 90-day backfill so purchases / revenue (added for the Growth Desk) cover history.
      const backfill = await prisma.socialSyncState.findUnique({
        where: { adAccountId_kind: { adAccountId: account.id, kind: ECOMMERCE_BACKFILL_KIND } },
        select: { backfillDoneAt: true },
      });
      const lastRead = await prisma.socialSyncState.findUnique({
        where: { adAccountId_kind: { adAccountId: account.id, kind: INSIGHTS_SYNC_KIND } },
        select: { lastSuccessAt: true, backfillDoneAt: true },
      });
      const lookbackDays = backfill?.backfillDoneAt
        ? insightsLookback(lastRead, startedAt)
        : ECOMMERCE_BACKFILL_DAYS;

      try {
        await readInsights(config, account, token, until, lookbackDays);
      } catch (error) {
        // Meta can find so many days too much to answer. The newest ones still have to be read;
        // the long read stays open, so it is tried again and reports know that days are missing.
        const tooMuch =
          error instanceof GraphApiError && !error.isAuthError && !error.isRateLimitError;
        if (!tooMuch || lookbackDays <= INSIGHT_LOOKBACK_DAYS) throw error;
        console.warn(
          `[ads-worker] ${lookbackDays} days refused for ${account.externalId}, reading ${INSIGHT_LOOKBACK_DAYS}: ${error.message}`
        );
        await readInsights(config, account, token, until, INSIGHT_LOOKBACK_DAYS);
        continue;
      }

      if (!backfill?.backfillDoneAt) {
        const now = new Date();
        await prisma.socialSyncState.upsert({
          where: { adAccountId_kind: { adAccountId: account.id, kind: ECOMMERCE_BACKFILL_KIND } },
          update: { backfillDoneAt: now, lastRunAt: now, lastSuccessAt: now },
          create: {
            organizationId: account.organizationId,
            adAccountId: account.id,
            kind: ECOMMERCE_BACKFILL_KIND,
            backfillDoneAt: now,
            lastRunAt: now,
            lastSuccessAt: now,
          },
        });
      }

      await markInsightsRead(account, startedAt, lookbackDays === ECOMMERCE_BACKFILL_DAYS);

      if (account.refreshNeeded) {
        await prisma.adAccount.update({
          where: { id: account.id },
          data: { refreshNeeded: false },
        });
      }
    } catch (error) {
      rethrowIfRetryable(error);
      if (error instanceof GraphApiError && error.isAuthError) {
        console.warn(
          `[ads-worker] Token invalid for ${account.externalId}; marked refreshNeeded`
        );
        await markRefreshNeeded(account.id);
        continue;
      }
      console.error(`[ads-worker] Failed to sync insights for ${account.externalId}`, error);
    }
  }
}

function processJob(job: Job) {
  switch (job.name) {
    case ADS_JOB.syncStructure:
      return syncStructure();
    case ADS_JOB.syncInsights:
      return syncInsights();
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startAdsWorker(): Promise<{ close(): Promise<void> }> {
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
      await worker.close();
      await closeAdsQueue();
    },
  };
}
