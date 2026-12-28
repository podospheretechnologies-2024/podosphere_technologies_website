import 'server-only';
import { GraphApiError } from '../integrations/providers/meta/graph-client';

type InsightValue = number | Record<string, number>;

/** One metric in the answer of Meta's `/insights`, for an account or for a post. */
export interface InsightRow {
  name: string;
  /** One entry per day. */
  values?: ({ value: InsightValue } & Record<string, unknown>)[];
  /** Sent instead of `values` when the request asks for metric_type=total_value or a breakdown. */
  total_value?: {
    value?: InsightValue;
    breakdowns?: {
      dimension_keys?: string[];
      results?: { dimension_values?: string[]; value?: number }[];
    }[];
  };
}

/** The number of a metric; null when Meta sent none, so "no data" never turns into 0. */
export function readValue(rows: InsightRow[] | undefined, metric: string): number | null {
  const row = rows?.find((entry) => entry.name === metric);
  const value = row?.total_value?.value ?? row?.values?.[0]?.value;
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    return Object.values(value).reduce((sum, entry) => sum + (Number(entry) || 0), 0);
  }
  return null;
}

/** A metric that comes split by kind, e.g. reactions: `{ like: 4, love: 1 }`. Null when it is empty. */
export function readParts(
  rows: InsightRow[] | undefined,
  metric: string
): Record<string, number> | null {
  const row = rows?.find((entry) => entry.name === metric);
  const value = row?.total_value?.value ?? row?.values?.[0]?.value;
  const parts = readBreakdown(rows, metric).map(({ values, value }) => [values[0], value] as const);
  if (parts.length === 0 && value && typeof value === 'object') {
    parts.push(...Object.entries(value).map(([key, count]) => [key, Number(count)] as const));
  }
  const known = parts.filter(([key, count]) => key && Number.isFinite(count));
  return known.length ? Object.fromEntries(known) : null;
}

/** The lines of a metric asked for with a `breakdown`. `values` follow the order of `dimension_keys`. */
export function readBreakdown(
  rows: InsightRow[] | undefined,
  metric: string
): { keys: string[]; values: string[]; value: number }[] {
  const row = rows?.find((entry) => entry.name === metric);
  return (row?.total_value?.breakdowns ?? []).flatMap((breakdown) =>
    (breakdown.results ?? []).flatMap(({ dimension_values, value }) =>
      dimension_values?.length && typeof value === 'number'
        ? [{ keys: breakdown.dimension_keys ?? [], values: dimension_values, value }]
        : []
    )
  );
}

/** Meta uses the code of a missing permission for "too few people saw this" as well. */
export function isTooFewPeople(error: unknown): boolean {
  return (
    error instanceof GraphApiError &&
    error.code === 10 &&
    /not enough|fewer than/i.test(error.message)
  );
}

export function isPermissionProblem(error: unknown): error is GraphApiError {
  return error instanceof GraphApiError && error.isPermissionError && !isTooFewPeople(error);
}

/** Meta doesn't know one of the metrics, or not for this object. Only then can the others still work. */
export function isBadMetric(error: unknown): boolean {
  return error instanceof GraphApiError && error.code === 100;
}

/** Dead tokens and rate limits stop a sync: every further request would fail the same way. */
export function stopsSync(error: unknown): error is GraphApiError {
  return error instanceof GraphApiError && (error.isAuthError || error.isRateLimitError);
}

const MAX_ERROR_TEXT = 500;

/** Why Meta refused, short enough to save. Meta repeats a broken token in its message, so that is cut out. */
export function graphErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .replace(/((?:access_token|input_token|appsecret_proof|client_secret)=)[^&\s"']+/gi, '$1***')
    .replace(/\bEAA[\w-]{8,}/g, '***')
    .replace(/\b[\w|-]{60,}/g, '***')
    .slice(0, MAX_ERROR_TEXT);
}
