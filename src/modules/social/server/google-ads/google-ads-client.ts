import 'server-only';
import { decrypt, encrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { WaitUntilError } from '../saved-answers/saved-answer';
import { goOnOrStop, StoppedError } from '../saved-answers/stop';
import {
  countOperation,
  googleAdsStop,
  quotaWait,
  stopGoogleAds,
  type GoogleErrorBody,
} from './google-ads-limits';

/*
 * The calls to Google: login, headers, errors, and one account ready to ask. Which numbers are read
 * and when: google-ads-sync.ts.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ADS_BASE = 'https://googleads.googleapis.com';
const DEFAULT_API_VERSION = 'v24';
/** A read that is saved must end before the lock on its row does. */
const READ_TIMEOUT_MS = 120_000;

export interface Metrics {
  costMicros?: string | number;
  impressions?: string | number;
  clicks?: string | number;
  ctr?: number;
  averageCpc?: string | number;
  conversions?: number;
  conversionsValue?: number;
  conversionsValuePerCost?: number;
  conversionsFromInteractionsRate?: number;
  searchImpressionShare?: number;
  searchBudgetLostImpressionShare?: number;
  searchRankLostImpressionShare?: number;
}

interface GaqlCustomer {
  id?: string;
  descriptiveName?: string;
  currencyCode?: string;
  timeZone?: string;
  manager?: boolean;
  status?: string;
}

interface Keyword {
  text?: string;
  matchType?: string;
}

interface RecommendationMetrics {
  impressions?: number;
  clicks?: number;
  costMicros?: string | number;
  conversions?: number;
  conversionsValue?: number;
}

export interface GaqlRow {
  customer?: GaqlCustomer;
  customerClient?: GaqlCustomer;
  campaign?: {
    resourceName?: string;
    id?: string;
    name?: string;
    status?: string;
    advertisingChannelType?: string;
    biddingStrategyType?: string;
  };
  campaignBudget?: {
    resourceName?: string;
    amountMicros?: string | number;
    explicitlyShared?: boolean;
    period?: string;
    referenceCount?: string | number;
  };
  adGroup?: { resourceName?: string; id?: string; name?: string; status?: string };
  adGroupAd?: {
    resourceName?: string;
    status?: string;
    ad?: {
      id?: string;
      name?: string;
      responsiveSearchAd?: { headlines?: { text?: string }[]; descriptions?: { text?: string }[] };
    };
  };
  adGroupCriterion?: {
    criterionId?: string;
    status?: string;
    keyword?: Keyword;
    qualityInfo?: { qualityScore?: number };
    ageRange?: { type?: string };
    gender?: { type?: string };
  };
  searchTermView?: { searchTerm?: string; status?: string };
  geoTargetConstant?: { id?: string; canonicalName?: string };
  currencyConstant?: { billableUnitMicros?: string | number };
  recommendation?: {
    type?: string;
    campaign?: string;
    campaigns?: string[];
    dismissed?: boolean;
    impact?: { baseMetrics?: RecommendationMetrics; potentialMetrics?: RecommendationMetrics };
  };
  leadFormSubmissionData?: {
    id?: string;
    submissionDateTime?: string;
    leadFormSubmissionFields?: { fieldType?: string; fieldValue?: string }[];
    customLeadFormSubmissionFields?: { questionText?: string; fieldValue?: string }[];
  };
  segments?: {
    date?: string;
    device?: string;
    hour?: number;
    geoTargetCity?: string;
    conversionActionName?: string;
    conversionActionCategory?: string;
    keyword?: { info?: Keyword };
  };
  metrics?: Metrics;
}

export type ConnectionRow = NonNullable<Awaited<ReturnType<typeof findConnection>>>;

export function findConnection(organizationId: string) {
  return prisma.socialGoogleAdsConnection.findUnique({ where: { organizationId } });
}

// Prefers the Ads-only OAuth client so the Google Ads access level can live on its own Cloud
// project; falls back to the Google client shared with Sheets, YouTube and Business Profile.
function oauthClient(): { clientId?: string; clientSecret?: string } {
  const env = getServerEnv();
  // Fall back as a pair, never field by field: an id from one Cloud project with a secret from
  // another passes isConfigured() and then dies at token exchange with an opaque invalid_client.
  // Half a GOOGLE_ADS_* pair is reported as missing instead.
  if (env.GOOGLE_ADS_CLIENT_ID || env.GOOGLE_ADS_CLIENT_SECRET) {
    return { clientId: env.GOOGLE_ADS_CLIENT_ID, clientSecret: env.GOOGLE_ADS_CLIENT_SECRET };
  }
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
}

export function missingEnv(): string[] {
  const { clientId, clientSecret } = oauthClient();
  const missing: string[] = [];
  if (!clientId) missing.push('GOOGLE_ADS_CLIENT_ID');
  if (!clientSecret) missing.push('GOOGLE_ADS_CLIENT_SECRET');
  return missing;
}

export function requireConfigured() {
  const missing = missingEnv();
  if (missing.length > 0) {
    throw new HttpError(400, `Google Ads is not configured. Set ${missing.join(', ')} in .env.`);
  }
  const env = getServerEnv();
  const { clientId, clientSecret } = oauthClient();
  return {
    clientId: clientId!,
    clientSecret: clientSecret!,
    developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN || undefined,
    defaultLoginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || undefined,
    version: env.GOOGLE_ADS_API_VERSION || DEFAULT_API_VERSION,
  };
}

export const num = (value: string | number | undefined) =>
  value === undefined || value === '' ? 0 : Number(value);

export async function tokenRequest(body: URLSearchParams, failure: string) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) throw new HttpError(401, failure);
  return (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
}

/** Google's own HTTP status beside the one we answer with: a change has to know what happened. */
export class GoogleAdsError extends HttpError {
  constructor(
    status: number,
    message: string,
    readonly googleStatus: number,
    /** A limit is reached: not to be asked again before this. */
    readonly waitUntil: Date | null = null
  ) {
    super(status, message);
  }
}

export async function getValidAccessToken(connection: ConnectionRow): Promise<string> {
  const expiresSoon =
    connection.tokenExpiration && connection.tokenExpiration.getTime() < Date.now() + 60_000;
  if (!expiresSoon) return decrypt(connection.accessToken);

  if (!connection.refreshToken) {
    throw new HttpError(401, 'Google session expired. Please connect Google Ads again.');
  }
  const { clientId, clientSecret } = requireConfigured();
  const refreshed = await tokenRequest(
    new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: decrypt(connection.refreshToken),
      grant_type: 'refresh_token',
    }),
    'Google session expired. Please connect Google Ads again.'
  );
  await prisma.socialGoogleAdsConnection.update({
    where: { id: connection.id },
    data: {
      accessToken: encrypt(refreshed.access_token),
      tokenExpiration: refreshed.expires_in
        ? new Date(Date.now() + refreshed.expires_in * 1000)
        : null,
    },
  });
  return refreshed.access_token;
}

/** Google's reason, fit for the screen and the change log: never with a token in it. */
async function toError(
  googleStatus: number,
  body: GoogleErrorBody | null | undefined,
  fallback: string,
  accessToken: string
): Promise<GoogleAdsError> {
  const wait = quotaWait(googleStatus, body);
  if (wait?.everyAccount) await stopGoogleAds(wait.until);
  const fail = (status: number, message: string) =>
    new GoogleAdsError(status, message, googleStatus, wait?.until ?? null);
  if (googleStatus === 401) {
    return fail(401, 'Google session expired. Please connect Google Ads again.');
  }
  if (googleStatus === 429) {
    return fail(429, 'Google Ads rate limit reached. Try again later.');
  }
  const detail =
    body?.error?.details?.[0]?.errors?.[0]?.message ?? body?.error?.message ?? fallback;
  const safe = [accessToken, getServerEnv().GOOGLE_ADS_DEVELOPER_TOKEN].reduce<string>(
    (text, secret) => (secret ? text.replaceAll(secret, '[hidden]') : text),
    detail
  );
  return fail(googleStatus === 403 ? 403 : 502, `Google Ads: ${safe}`);
}

export async function adsRequest<T>(
  path: string,
  accessToken: string,
  loginCustomerId: string | undefined,
  init: RequestInit = {}
): Promise<T> {
  const { developerToken, version } = requireConfigured();
  void countOperation();
  const response = await fetch(`${ADS_BASE}/${version}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(developerToken ? { 'developer-token': developerToken } : {}),
      'Content-Type': 'application/json',
      ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}),
    },
  });
  if (!response.ok) {
    const parsed = (await response.json().catch(() => null)) as
      GoogleErrorBody | GoogleErrorBody[] | null;
    const body = Array.isArray(parsed) ? parsed[0] : parsed;
    throw await toError(response.status, body, response.statusText, accessToken);
  }
  return (await response.json()) as T;
}

export async function gaql(
  customerId: string,
  accessToken: string,
  loginCustomerId: string | undefined,
  query: string,
  signal?: AbortSignal
): Promise<GaqlRow[]> {
  const batches = await adsRequest<(GoogleErrorBody & { results?: GaqlRow[] })[]>(
    `customers/${customerId}/googleAds:searchStream`,
    accessToken,
    loginCustomerId,
    { method: 'POST', body: JSON.stringify({ query }), signal }
  );
  // Google can stop halfway through an answer that began well: that is not the whole answer.
  const failed = batches.find((batch) => batch.error);
  if (failed) {
    throw await toError(failed.error?.code ?? 500, failed, 'The answer broke off', accessToken);
  }
  return batches.flatMap((batch) => batch.results ?? []);
}

/** The account of this scope, without asking Google. */
export async function findGoogleAdsAccount(scope: ClientScope, googleCustomerId: string) {
  const row = await prisma.socialGoogleAdsAccount.findFirst({
    where: { googleCustomerId, ...scopeWhere(scope) },
    include: { connection: true },
  });
  if (!row) throw new HttpError(404, 'Google Ads account not found');
  return row;
}

export type GoogleAdsAccountRow = Awaited<ReturnType<typeof findGoogleAdsAccount>>;

/** For the job, which has no person and so no scope: the id comes from our own list of accounts. */
export function findSyncAccount(id: string): Promise<GoogleAdsAccountRow | null> {
  return prisma.socialGoogleAdsAccount.findUnique({ where: { id }, include: { connection: true } });
}

async function openRow(row: GoogleAdsAccountRow) {
  const { googleCustomerId } = row;
  const accessToken = await getValidAccessToken(row.connection);
  const login = row.loginCustomerId ?? undefined;
  return {
    row,
    run: (query: string, signal?: AbortSignal) =>
      gaql(googleCustomerId, accessToken, login, query, signal),
    /** The path comes after `customers/<id>/`, so a call can't leave this account. */
    post: <T>(path: string, body: unknown, signal?: AbortSignal) =>
      adsRequest<T>(`customers/${googleCustomerId}/${path}`, accessToken, login, {
        method: 'POST',
        body: JSON.stringify(body),
        signal,
      }),
  };
}

/** One Google Ads account of this scope, ready to ask. */
export async function openGoogleAdsAccount(scope: ClientScope, googleCustomerId: string) {
  return openRow(await findGoogleAdsAccount(scope, googleCustomerId));
}

export interface GoogleReadOptions {
  /** The person asked for new numbers. */
  fresh?: boolean;
  /** Where a read goes that nobody waits for; without it, after the response. */
  later?: (run: () => Promise<void>) => void;
}

export type GoogleAdsRun = (query: string) => Promise<GaqlRow[]>;

/**
 * Does `work` with this account for an answer that is saved. Nothing is asked while Google has said
 * stop, and whatever goes wrong comes out as a reason that a person may read: it is saved too.
 */
export async function readForSaving<T>(
  row: GoogleAdsAccountRow,
  work: (run: GoogleAdsRun) => Promise<T>
): Promise<T> {
  const stop = await googleAdsStop();
  if (stop) throw new WaitUntilError('The limit of Google Ads is reached.', stop);
  const google = await openRow(row).catch(forPeople);
  try {
    return await work(async (query) => {
      goOnOrStop();
      return google.run(query, AbortSignal.timeout(READ_TIMEOUT_MS)).catch(forPeople);
    });
  } catch (error) {
    if (
      error instanceof HttpError ||
      error instanceof WaitUntilError ||
      error instanceof StoppedError
    ) {
      throw error;
    }
    console.error('[google-ads] the numbers could not be saved', error);
    throw new HttpError(500, 'The numbers could not be saved.');
  }
}

/** Google said no, to this login or for this account. Kept in the saved reason, for the job. */
const REFUSED = 'Refused by ';
export const isClearRefusal = (reason: string | null) => Boolean(reason?.startsWith(REFUSED));

function forPeople(error: unknown): never {
  if (error instanceof GoogleAdsError && error.waitUntil) {
    throw new WaitUntilError(error.message, error.waitUntil);
  }
  if (error instanceof GoogleAdsError && error.googleStatus === 403) {
    throw new HttpError(403, `${REFUSED}${error.message}`);
  }
  if (error instanceof HttpError) throw error;
  throw new HttpError(502, 'The connection to Google failed.');
}

export function normalizeStatus(status: string | undefined): string {
  if (status === 'ENABLED') return 'ACTIVE';
  return status ?? 'UNKNOWN';
}
