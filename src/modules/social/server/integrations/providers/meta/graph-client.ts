import { createHmac } from 'node:crypto';

/**
 * Minimal Meta Graph API client. Deliberately free of `server-only` and env access so the
 * CLI scripts can use it too; callers pass the version, token and (optional) app secret.
 */

export interface GraphConfig {
  version: string;
  /** When set, every call carries `appsecret_proof` (required if "Require App Secret" is on). */
  appSecret?: string;
}

/** Meta rate-limit / throttle Graph error codes (retryable). */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);

/** The codes for the limit of a single Page, Instagram account or ad account. */
const ACCOUNT_LIMIT_CODES = { from: 80000, to: 80014 };

/** Missing permission / unapproved feature. Only App Review clears these; a retry never does. */
const PERMISSION_CODES = new Set([10, 200]);

/** Code-190 subcodes meaning the token really expired / was invalidated (460 password changed, 463 expired, 467 invalid). */
const TOKEN_EXPIRY_SUBCODES = new Set([460, 463, 467]);

/** Back off before the next page when any usage metric reaches this percent. */
const USAGE_BACKOFF_THRESHOLD = 75;
const USAGE_BACKOFF_MS = 2_000;

export const GRAPH_GET_ALL_DEFAULT_MAX_PAGES = 25;

export class GraphApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
    public subcode?: number,
    public type?: string,
    public fbtraceId?: string,
    /** Meta's own explanation for people; often the only place with the real reason. */
    public userMessage?: string,
    /** A limit: how long Meta says it takes until calls are allowed again. */
    public regainMs?: number
  ) {
    super(message);
  }

  /**
   * Token expired or revoked: the user has to reconnect. Code 190 also carries subcodes that are not
   * a dead token, so only the real expiry/invalidation subcodes (or no subcode) count.
   */
  get isAuthError() {
    if (this.code !== 190) return false;
    return (
      this.subcode === undefined || this.subcode === null || TOKEN_EXPIRY_SUBCODES.has(this.subcode)
    );
  }

  /** App / user / page rate limit — safe for BullMQ exponential backoff. */
  get isRateLimitError() {
    return this.code !== undefined && (RATE_LIMIT_CODES.has(this.code) || this.isAccountLimitError);
  }

  /** A rate limit of this one account: a sync over many can go on with the others. */
  get isAccountLimitError() {
    const { from, to } = ACCOUNT_LIMIT_CODES;
    return this.code !== undefined && this.code >= from && this.code <= to;
  }

  /**
   * The app lacks a permission or feature this endpoint needs (e.g. `pages_read_user_content`,
   * Page Public Content Access). Pending App Review — the token is fine, so don't mark the
   * integration refreshNeeded, and don't retry: the next call fails the same way.
   */
  get isPermissionError() {
    return this.code !== undefined && PERMISSION_CODES.has(this.code);
  }
}

type Params = Record<string, string | number | boolean | undefined>;

export interface GraphGetAllOptions {
  /** Cap on `paging.next` hops (default 25). */
  maxPages?: number;
}

export async function graphGet<T>(
  config: GraphConfig,
  path: string,
  token: string,
  params: Params = {},
  signal?: AbortSignal
): Promise<T> {
  // The OAuth code exchange has no token yet; it authenticates with client_secret instead.
  return fetchJson<T>(buildGraphUrl(config, path, token, params), { signal });
}

/**
 * Continue from an already-fetched Graph list page, following `paging.next` up to `maxPages`.
 * Used for nested lists (e.g. `business_discovery.media`) where the first page comes from a field expansion.
 */
export async function graphCollectAll<T>(
  config: GraphConfig,
  token: string,
  firstPage: GraphList<T>,
  options: GraphGetAllOptions = {}
): Promise<T[]> {
  const maxPages = options.maxPages ?? GRAPH_GET_ALL_DEFAULT_MAX_PAGES;
  const items: T[] = [...(firstPage.data ?? [])];
  let nextUrl: string | undefined = firstPage.paging?.next;

  for (let page = 1; page < maxPages && nextUrl; page += 1) {
    const result = await fetchJson<GraphList<T>>(
      withAppSecretProof(new URL(nextUrl), config, token)
    );
    items.push(...(result.data ?? []));
    nextUrl = result.paging?.next;
    if (!result.data?.length) break;
  }

  return items;
}

/**
 * Fetch every page of a Graph list edge, following `paging.next` up to `maxPages`.
 * Applies usage-header backoff between pages when Meta reports high load.
 */
export async function graphGetAll<T>(
  config: GraphConfig,
  path: string,
  token: string,
  params: Params = {},
  options: GraphGetAllOptions = {}
): Promise<T[]> {
  const first = await graphGet<GraphList<T>>(config, path, token, params);
  return graphCollectAll(config, token, first, options);
}

/** JSON POST (WhatsApp Cloud API). The token goes in the Authorization header, not the URL. */
export async function graphPost<T>(
  config: GraphConfig,
  path: string,
  token: string,
  body: unknown,
  signal?: AbortSignal
): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${config.version}/${path.replace(/^\//, '')}`);
  if (config.appSecret) {
    url.searchParams.set(
      'appsecret_proof',
      createHmac('sha256', config.appSecret).update(token).digest('hex')
    );
  }
  return fetchJson<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal,
  });
}

/** DELETE a Graph object (e.g. Facebook / Instagram comment). */
export async function graphDelete<T>(config: GraphConfig, path: string, token: string): Promise<T> {
  const url = buildGraphUrl(config, path, token, {});
  return fetchJson<T>(url, { method: 'DELETE' });
}

function buildGraphUrl(config: GraphConfig, path: string, token: string, params: Params): URL {
  const url = new URL(`https://graph.facebook.com/${config.version}/${path.replace(/^\//, '')}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  if (token) {
    url.searchParams.set('access_token', token);
    if (config.appSecret) {
      url.searchParams.set(
        'appsecret_proof',
        createHmac('sha256', config.appSecret).update(token).digest('hex')
      );
    }
  }
  return url;
}

function withAppSecretProof(url: URL, config: GraphConfig, token: string): URL {
  if (config.appSecret && token) {
    url.searchParams.set(
      'appsecret_proof',
      createHmac('sha256', config.appSecret).update(token).digest('hex')
    );
  }
  return url;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type UsageEntry = Record<string, unknown>;

/** A usage header as an object; `{}` when it is missing or odd. */
function usageHeader(headers: Headers, name: string): UsageEntry {
  try {
    const parsed: unknown = JSON.parse(headers.get(name) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as UsageEntry) : {};
  } catch {
    return {};
  }
}

/** The usage buckets of every business, page and ad account in `x-business-use-case-usage`. */
const businessUsage = (headers: Headers): UsageEntry[] =>
  Object.values(usageHeader(headers, 'x-business-use-case-usage')).flatMap((entries) =>
    Array.isArray(entries) ? (entries as UsageEntry[]) : []
  );

const highest = (entries: UsageEntry[], fields: string[]) =>
  Math.max(0, ...entries.flatMap((entry) => fields.map((field) => Number(entry?.[field]) || 0)));

/** Highest percent of any limit that Meta reports with an answer. */
function usagePercent(headers: Headers): number {
  return highest(
    [
      usageHeader(headers, 'x-app-usage'),
      ...businessUsage(headers),
      usageHeader(headers, 'x-ad-account-usage'),
      usageHeader(headers, 'x-fb-ads-insights-throttle'),
    ],
    ['call_count', 'total_cputime', 'total_time', 'acc_id_util_pct', 'app_id_util_pct']
  );
}

/** Meta gives this in minutes, and only while a limit is reached. */
function regainMsOf(headers: Headers): number | undefined {
  const minutes = highest(businessUsage(headers), ['estimated_time_to_regain_access']);
  return minutes > 0 ? minutes * 60_000 : undefined;
}

async function maybeBackoffFromUsageHeaders(headers: Headers): Promise<void> {
  const usage = usagePercent(headers);
  if (usage < USAGE_BACKOFF_THRESHOLD) return;
  const delayMs = USAGE_BACKOFF_MS + Math.floor((usage - USAGE_BACKOFF_THRESHOLD) * 80);
  await sleep(delayMs);
}

async function fetchJson<T>(url: URL, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
    cache: 'no-store',
  });
  const body = await res.json().catch(() => ({}));

  if (!res.ok || body.error) {
    const e = body.error ?? {};
    if (e.code === 190) {
      console.warn(
        `[graph] code 190 subcode ${e.error_subcode ?? 'none'}: ${String(e.message ?? '').slice(0, 160)}`
      );
    }
    throw new GraphApiError(
      e.message ?? `Graph API request failed (${res.status})`,
      res.status,
      e.code,
      e.error_subcode,
      e.type,
      e.fbtrace_id,
      e.error_user_msg || undefined,
      regainMsOf(res.headers)
    );
  }

  // Delay before the caller’s next page/request when Meta reports high usage. Not with a time
  // limit: that caller is waited for.
  if (!init.signal) await maybeBackoffFromUsageHeaders(res.headers);

  return body as T;
}

// ─── Shapes we read ──────────────────────────────────────────────────────────

export interface GraphPage {
  id: string;
  name: string;
  access_token?: string;
  category?: string;
  tasks?: string[];
  picture?: { data: { url: string } };
  instagram_business_account?: { id: string; username?: string; profile_picture_url?: string };
}

export interface GraphList<T> {
  data: T[];
  paging?: { next?: string; cursors?: { after?: string; before?: string } };
}
