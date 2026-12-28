import 'server-only';
import { z } from 'zod';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type {
  PinterestAccountAnalytics,
  PinterestNumbers,
  PinterestPinAnalytics,
} from '../../types/pinterest';
import {
  findPinterestChannel,
  pinterestReader,
} from '../integrations/providers/pinterest/pinterest-read';

/*
 * Pinterest's numbers, asked for when somebody looks and never stored: its developer guidelines do
 * not allow keeping what is read through the API. So there is no Pinterest in the analytics worker.
 */
const DEFAULT_DAYS = 30;
/** Pinterest gives nothing older than 90 days. */
const MAX_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const id = z.string().min(1).max(64);
const error = `Send a postId or an integrationId, and days from 1 to ${MAX_DAYS}`;
const days = z.coerce
  .number({ error })
  .int({ error })
  .min(1, { error })
  .max(MAX_DAYS, { error })
  .default(DEFAULT_DAYS);

export const pinterestAnalyticsQuerySchema = z.union(
  [z.strictObject({ postId: id, days }), z.strictObject({ integrationId: id, days })],
  { error }
);

const METRICS = {
  IMPRESSION: 'impressions',
  SAVE: 'saves',
  PIN_CLICK: 'pinClicks',
  OUTBOUND_CLICK: 'outboundClicks',
} as const satisfies Record<string, keyof PinterestNumbers>;
const METRIC_TYPES = Object.keys(METRICS);

type MetricValues = Record<string, number> | undefined;

interface AnalyticsResult {
  summary_metrics?: MetricValues;
  daily_metrics?: { date?: string; data_status?: string; metrics?: MetricValues }[];
  /** Only for a pin. */
  lifetime_metrics?: MetricValues;
}

/** Named after the split; without one there is a single entry, `all`. */
type AnalyticsAnswer = Record<string, AnalyticsResult | undefined>;

function numberOf(values: MetricValues, metric: string): number | null {
  const value = values?.[metric];
  return typeof value === 'number' ? value : null;
}

function toNumbers(values: MetricValues): PinterestNumbers {
  return Object.fromEntries(
    Object.entries(METRICS).map(([metric, name]) => [name, numberOf(values, metric)])
  ) as unknown as PinterestNumbers;
}

/** The last `count` days in UTC, today included. */
function period(count: number): { from: string; to: string } {
  const now = Date.now();
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  return { from: day(now - (count - 1) * DAY_MS), to: day(now) };
}

function readAnswer(answer: AnalyticsAnswer | null) {
  const result = answer?.all ?? Object.values(answer ?? {})[0];
  return {
    lifetime: result?.lifetime_metrics,
    totals: toNumbers(result?.summary_metrics),
    days: (result?.daily_metrics ?? []).flatMap(({ date, data_status: status, metrics }) =>
      date ? [{ date, ready: status === 'READY', ...toNumbers(metrics) }] : []
    ),
  };
}

export async function pinterestAccountAnalytics(
  scope: ClientScope,
  integrationId: string,
  dayCount = DEFAULT_DAYS
): Promise<PinterestAccountAnalytics> {
  const integration = await findPinterestChannel(scope, integrationId);
  const get = await pinterestReader(integration);
  const { from, to } = period(dayCount);
  const { totals, days: daily } = readAnswer(
    await get<AnalyticsAnswer>('/user_account/analytics', {
      start_date: from,
      end_date: to,
      metric_types: METRIC_TYPES.join(','),
    })
  );
  return { integrationId: integration.id, from, to, totals, days: daily };
}

/** Numbers of a pin that was published from here; a pin made elsewhere has no post to ask for. */
export async function pinterestPinAnalytics(
  scope: ClientScope,
  postId: string,
  dayCount = DEFAULT_DAYS
): Promise<PinterestPinAnalytics> {
  const post = await prisma.socialPost.findFirst({
    where: { id: postId, ...scopeWhere(scope), deletedAt: null },
    select: { id: true, integrationId: true, state: true, releaseId: true },
  });
  if (!post) throw new HttpError(404, 'Post not found');
  const integration = await findPinterestChannel(scope, post.integrationId);
  if (post.state !== 'PUBLISHED' || !post.releaseId) {
    throw new HttpError(409, 'This post is not on Pinterest yet');
  }

  const get = await pinterestReader(integration);
  const { from, to } = period(dayCount);
  const {
    lifetime,
    totals,
    days: daily,
  } = readAnswer(
    await get<AnalyticsAnswer>(`/pins/${encodeURIComponent(post.releaseId)}/analytics`, {
      start_date: from,
      end_date: to,
      metric_types: [...METRIC_TYPES, 'TOTAL_COMMENTS', 'TOTAL_REACTIONS'].join(','),
    })
  );
  return {
    postId: post.id,
    from,
    to,
    totals,
    days: daily,
    comments: numberOf(lifetime, 'TOTAL_COMMENTS'),
    reactions: numberOf(lifetime, 'TOTAL_REACTIONS'),
  };
}
