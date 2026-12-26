import 'server-only';
import {
  GraphApiError,
  graphGet,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';

export type AccountInsightMetric = 'reach' | 'impressions' | 'profile_views' | 'website_clicks';

interface InsightRow {
  name: string;
  /** One entry per day. */
  values?: { value: number | Record<string, number> }[];
  /** Sent instead of `values` when the request asks for metric_type=total_value. */
  total_value?: { value?: number };
}

interface InsightRequest {
  saveAs: AccountInsightMetric;
  metric: string;
  /** Instagram gives every account metric except reach only as a total. */
  total?: boolean;
}

/**
 * One request per number: a metric that Meta has retired fails the whole call, so asking for
 * several at once loses the good ones too. Checked against Graph v26.
 *
 * Facebook retired page_impressions_unique for all versions in June 2026; media views replace
 * impressions. It has no Page metric for website clicks any more, so that one stays empty.
 */
const REQUESTS: Record<'facebook' | 'instagram', InsightRequest[]> = {
  facebook: [
    { saveAs: 'reach', metric: 'page_total_media_view_unique' },
    { saveAs: 'impressions', metric: 'page_media_view' },
    { saveAs: 'profile_views', metric: 'page_views_total' },
  ],
  instagram: [
    { saveAs: 'reach', metric: 'reach' },
    { saveAs: 'impressions', metric: 'views', total: true },
    { saveAs: 'profile_views', metric: 'profile_views', total: true },
    { saveAs: 'website_clicks', metric: 'website_clicks', total: true },
  ],
};

function readValue(rows: InsightRow[] | undefined, metric: string): number | null {
  const row = rows?.find((entry) => entry.name === metric);
  const value = row?.total_value?.value ?? row?.values?.[0]?.value;
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    return Object.values(value).reduce((sum, entry) => sum + (Number(entry) || 0), 0);
  }
  return null;
}

/**
 * The latest daily numbers of a Facebook Page or Instagram account. A number Meta doesn't give is
 * left out. Dead tokens and rate limits are thrown for the caller to handle; so is a permission that
 * is missing from the start, because every further request would fail the same way.
 */
export async function fetchAccountInsights(
  config: GraphConfig,
  provider: 'facebook' | 'instagram',
  accountId: string,
  token: string
): Promise<Partial<Record<AccountInsightMetric, number>>> {
  const result: Partial<Record<AccountInsightMetric, number>> = {};

  for (const { saveAs, metric, total } of REQUESTS[provider]) {
    try {
      const res = await graphGet<GraphList<InsightRow>>(config, `${accountId}/insights`, token, {
        metric,
        period: 'day',
        ...(total ? { metric_type: 'total_value' } : {}),
      });
      const value = readValue(res.data, metric);
      if (value !== null) result[saveAs] = value;
    } catch (error) {
      if (error instanceof GraphApiError && (error.isAuthError || error.isRateLimitError))
        throw error;
      if (
        error instanceof GraphApiError &&
        error.isPermissionError &&
        !Object.keys(result).length
      ) {
        throw error;
      }
      console.warn(
        `[analytics-worker] ${provider}:${accountId} insight "${metric}" unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  return result;
}
