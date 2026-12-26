import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { addLocalDays, fromLocal, localDayKey, toLocal } from '@/shared/lib/zoned-time';
import {
  GraphApiError,
  graphGet,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';

/** Canonical SocialInsightDaily.metric keys. */
export type DailyInsightMetric =
  'followers' | 'reach' | 'impressions' | 'profile_views' | 'website_clicks';

/** Meta's insight days run from midnight to midnight Pacific time (`end_time` is 07:00 or 08:00 UTC). */
const META_TIME_ZONE = 'America/Los_Angeles';
/** Meta can take up to 48 hours to finish a day, so the last three full days are read again each run. */
const DAYS_TO_READ = 3;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Current Page metrics and what they are saved as. page_impressions_unique was removed in June 2026
 * and page_website_clicks is gone. page_total_actions is not its replacement: it counts taps on
 * contact info and the button, so it must not be saved as website clicks.
 */
const FACEBOOK_METRICS: Record<string, DailyInsightMetric> = {
  page_total_media_view_unique: 'reach',
  page_media_view: 'impressions',
  page_views_total: 'profile_views',
};

/**
 * Current Instagram account metrics and what they are saved as. `impressions`, `profile_views` and
 * `website_clicks` are no longer in Meta's list. profile_links_taps counts taps on the address, call,
 * email and text buttons, so it is not a stand-in for website clicks.
 */
const INSTAGRAM_METRICS: Record<string, DailyInsightMetric> = {
  reach: 'reach',
  views: 'impressions',
};

interface DailyRow {
  name: string;
  values?: { value?: number; end_time?: string }[];
}

interface TotalValueRow {
  name: string;
  total_value?: { value?: number };
}

interface DailyInsightsTarget {
  integrationId: string;
  /** Page id or Instagram account id. */
  objectId: string;
  token: string;
}

export async function upsertDailyMetric(
  integrationId: string,
  date: Date,
  metric: DailyInsightMetric,
  value: number | null | undefined
): Promise<void> {
  if (value === null || value === undefined || !Number.isFinite(value)) return;
  await prisma.socialInsightDaily.upsert({
    where: { integrationId_date_metric: { integrationId, date, metric } },
    update: { value },
    create: { integrationId, date, metric, value },
  });
}

/** Dead tokens and rate limits stop the channel; anything else only costs the metric that failed. */
function rethrowIfChannelStops(error: unknown): void {
  if (error instanceof GraphApiError && (error.isAuthError || error.isRateLimitError)) throw error;
}

/** Meta does not know the metric (100) or does not allow it: the next call fails the same way. */
function isRefused(error: unknown): boolean {
  return error instanceof GraphApiError && (error.code === 100 || error.isPermissionError);
}

function warnUnavailable(objectId: string, metric: string, error: unknown): void {
  console.warn(
    `[analytics-worker] ${objectId} insight ${metric} unavailable: ${
      error instanceof Error ? error.message : String(error)
    }`
  );
}

/** The last full Meta days, oldest first. */
function recentDays(now: Date) {
  const today = toLocal(now, META_TIME_ZONE);
  return Array.from({ length: DAYS_TO_READ }, (_, index) => {
    const day = addLocalDays(today, index - DAYS_TO_READ);
    return {
      date: new Date(`${localDayKey(day)}T00:00:00Z`),
      since: Math.floor(fromLocal(day, 0, META_TIME_ZONE).getTime() / 1000),
      /** Last second of the day: Meta counts both ends of the range. */
      until: Math.floor(fromLocal(addLocalDays(day, 1), 0, META_TIME_ZONE).getTime() / 1000) - 1,
    };
  });
}

/** The day a value covers. `end_time` is the midnight that closes it, so 12 hours earlier is inside it. */
function dayOfEndTime(endTime: string | undefined, now: Date): Date | null {
  const end = endTime ? new Date(endTime) : null;
  if (!end || Number.isNaN(end.getTime()) || end > now) return null;
  const inside = new Date(end.getTime() - 12 * HOUR_MS);
  return new Date(`${localDayKey(toLocal(inside, META_TIME_ZONE))}T00:00:00Z`);
}

/** One call per metric: Meta fails the whole call when one metric in it is not accepted. */
export async function syncFacebookDailyInsights(
  config: GraphConfig,
  { integrationId, objectId, token }: DailyInsightsTarget,
  now = new Date()
): Promise<void> {
  const [oldest] = recentDays(now);
  for (const [metric, savedAs] of Object.entries(FACEBOOK_METRICS)) {
    let rows: DailyRow[];
    try {
      const res = await graphGet<GraphList<DailyRow>>(config, `${objectId}/insights`, token, {
        metric,
        period: 'day',
        since: oldest.since,
        until: Math.floor(now.getTime() / 1000),
      });
      rows = res.data ?? [];
    } catch (error) {
      rethrowIfChannelStops(error);
      warnUnavailable(objectId, metric, error);
      continue;
    }
    for (const { value, end_time } of rows.find((row) => row.name === metric)?.values ?? []) {
      const date = dayOfEndTime(end_time, now);
      if (date) await upsertDailyMetric(integrationId, date, savedAs, value);
    }
  }
}

/**
 * Every Instagram metric but reach needs `metric_type=total_value`, which answers with one number for
 * the whole range. So each day is its own call, with all metrics in it: three calls per account.
 * When Meta refuses that call the metrics are asked for one by one, and a refused one is dropped.
 */
export async function syncInstagramDailyInsights(
  config: GraphConfig,
  { integrationId, objectId, token }: DailyInsightsTarget,
  now = new Date()
): Promise<void> {
  let metrics = Object.keys(INSTAGRAM_METRICS);

  for (const { date, since, until } of recentDays(now)) {
    const read = async (names: string[]) => {
      const res = await graphGet<GraphList<TotalValueRow>>(config, `${objectId}/insights`, token, {
        metric: names.join(','),
        period: 'day',
        metric_type: 'total_value',
        since,
        until,
      });
      return res.data ?? [];
    };

    let rows: TotalValueRow[] = [];
    try {
      if (metrics.length > 0) rows = await read(metrics);
    } catch (groupError) {
      rethrowIfChannelStops(groupError);
      for (const metric of metrics) {
        try {
          rows.push(...(await read([metric])));
        } catch (error) {
          rethrowIfChannelStops(error);
          warnUnavailable(objectId, metric, error);
          if (isRefused(error)) metrics = metrics.filter((name) => name !== metric);
        }
      }
    }

    for (const row of rows) {
      const savedAs = INSTAGRAM_METRICS[row.name];
      if (savedAs) await upsertDailyMetric(integrationId, date, savedAs, row.total_value?.value);
    }
  }
}
