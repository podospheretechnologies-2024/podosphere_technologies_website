import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import {
  GraphApiError,
  graphGet,
  graphPost,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';
import { goOnOrStop } from '../saved-answers/stop';
import type { GraphInsight } from './ads-graph-map';

/* Every call to Meta for the Ads pages: errors never hold the token. */

export const PAGE_SIZE = 100;
export const MAX_PAGES = 20;

export function adsGraphConfig(): GraphConfig {
  const env = getServerEnv();
  return { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined };
}

async function markAccountRefreshNeeded(externalId: string): Promise<void> {
  await prisma.adAccount.updateMany({
    where: { externalId },
    data: { refreshNeeded: true },
  });
}

/** Meta refused a call. Keeps Graph's own code, so a caller can tell "no" from "no clear answer". */
export class AdsGraphError extends HttpError {
  constructor(
    error: GraphApiError,
    token: string,
    readonly graphStatus = error.status,
    readonly graphCode = error.code,
    readonly graphSubcode = error.subcode
  ) {
    super(502, `Meta: ${withoutToken(error.userMessage || error.message, token)}`);
  }
}

/** Meta does not take the login any more. */
export class AdsAuthError extends HttpError {
  constructor(
    message = 'The Meta ad account token is expired or revoked. Reconnect the ad account from the Ads page.'
  ) {
    super(503, message);
  }
}

/** A limit of Meta. `regainMs`: how long Meta says it lasts. */
export class AdsLimitError extends HttpError {
  constructor(readonly regainMs?: number) {
    super(429, 'Meta rate limit reached for this ad account. Try again in a few minutes.');
  }
}

/** Graph "invalid parameter": the field itself is refused, not a passing failure. */
export const INVALID_PARAMETER_CODE = 100;
/** With this subcode the same code means "Please reduce the amount of data you're asking for". */
const TOO_MUCH_SUBCODE = 1487534;

/** Meta finds the question too big. It says so with code 1 as well. */
export const isTooMuchError = (error: unknown) =>
  error instanceof AdsGraphError &&
  (error.graphCode === 1 ||
    (error.graphCode === INVALID_PARAMETER_CODE && error.graphSubcode === TOO_MUCH_SUBCODE));

/** With this subcode it means "no such object, or this login may not see it". */
const NO_OBJECT_SUBCODE = 33;
const LOGIN_CODE = 190;

/**
 * For a call about the ad account itself: the login has no way in any more. All kinds of code 190
 * count here, also the ones that are no dead token for a Page.
 */
export const isAccessLost = (error: unknown) =>
  error instanceof AdsGraphError &&
  (error.graphCode === LOGIN_CODE ||
    (error.graphCode === INVALID_PARAMETER_CODE && error.graphSubcode === NO_OBJECT_SUBCODE));

/**
 * Fewer days can help. "Too much data" and timeouts of Meta have many codes, so it is every refusal
 * but the ones about the login or about the question itself.
 */
export const isMaybeTooMuch = (error: unknown) =>
  error instanceof AdsGraphError &&
  !isAccessLost(error) &&
  (isTooMuchError(error) || error.graphCode !== INVALID_PARAMETER_CODE);

/** Meta will never answer this field, or not to this login. */
const isRefusedField = (error: HttpError) =>
  error.status === 403 ||
  (error instanceof AdsGraphError &&
    error.graphCode === INVALID_PARAMETER_CODE &&
    !isTooMuchError(error));

/** Meta repeats a broken token in some of its messages. */
function withoutToken(message: string, token: string): string {
  return (token ? message.split(token).join('[hidden]') : message).replace(
    /access_token=[^&\s"']+/gi,
    'access_token=[hidden]'
  );
}

/**
 * One field that Meta does not know or does not allow fails the whole insights call. The extra
 * columns are optional, so then the call is made again with the fields that always worked.
 */
export async function withExtraFields(
  fields: string,
  extra: string,
  load: (fields: string) => Promise<GraphInsight[]>,
  /** For numbers that are kept: a passing failure must not look like "Meta has no such count". */
  options: { onlyWhenRefused?: boolean } = {}
): Promise<GraphInsight[]> {
  try {
    return await load(`${fields},${extra}`);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    const again = options.onlyWhenRefused
      ? isRefusedField(error)
      : error.status === 502 || error.status === 403;
    if (!again) throw error;
    return load(fields);
  }
}

/** One Graph read with a stored ad account token; errors never hold the token. */
export async function adsGraphGet<T>(
  token: string,
  path: string,
  params: Record<string, string | number | undefined> = {},
  accountExternalId?: string
): Promise<T> {
  try {
    return await graphGet<T>(adsGraphConfig(), path, token, params);
  } catch (error) {
    if (error instanceof GraphApiError) {
      if (error.isAuthError) {
        if (accountExternalId) await markAccountRefreshNeeded(accountExternalId);
        throw new AdsAuthError();
      }
      if (error.code === 10 || error.code === 200 || error.code === 294) {
        throw new HttpError(
          403,
          'The connected Facebook login may not read this ad account. Ask a workspace admin to connect one that may.'
        );
      }
      if (error.isRateLimitError) {
        throw new AdsLimitError(error.regainMs);
      }
      throw new AdsGraphError(error, token);
    }
    throw error;
  }
}

/** One Graph write; only ads-write.service.ts uses it. */
export async function adsGraphPost<T>(
  token: string,
  path: string,
  body: unknown,
  accountExternalId?: string
): Promise<T> {
  try {
    return await graphPost<T>(adsGraphConfig(), path, token, body);
  } catch (error) {
    if (error instanceof GraphApiError) {
      if (error.isAuthError) {
        if (accountExternalId) await markAccountRefreshNeeded(accountExternalId);
        throw new AdsAuthError();
      }
      if (error.code === 10 || error.code === 200 || error.code === 294) {
        throw new HttpError(
          403,
          'This ad account is connected for reading only, so ads cannot be changed from here. Do it in Ads Manager.'
        );
      }
      if (error.code === 17 || error.code === 80004) {
        throw new AdsLimitError(error.regainMs);
      }
      throw new AdsGraphError(error, token);
    }
    throw error;
  }
}

type GraphPagedList<T> = GraphList<T> & {
  paging?: { cursors?: { after?: string }; next?: string };
};

/**
 * Every page of a list. `complete` is false when it was cut off at `maxPages`. Large pages save
 * calls; when Meta finds them too much, the list is read again in pages of 100.
 */
export async function getList<T>(
  token: string,
  path: string,
  params: Record<string, string | number>,
  options: { pageSize?: number; maxPages?: number; accountExternalId?: string } = {}
): Promise<{ rows: T[]; complete: boolean }> {
  const { pageSize = PAGE_SIZE, maxPages = MAX_PAGES, accountExternalId } = options;
  const rows: T[] = [];
  let after: string | undefined;
  try {
    for (let page = 0; page < maxPages; page += 1) {
      goOnOrStop();
      const result = await adsGraphGet<GraphPagedList<T>>(
        token,
        path,
        { ...params, limit: pageSize, ...(after ? { after } : {}) },
        accountExternalId
      );
      rows.push(...(result.data ?? []));
      after = result.paging?.cursors?.after;
      // Meta sends `after` on the last page as well; only `next` says that there is more.
      if (!result.paging?.next || !after || !result.data?.length) return { rows, complete: true };
    }
  } catch (error) {
    if (pageSize <= PAGE_SIZE || !isTooMuchError(error)) throw error;
    return getList(token, path, params, { ...options, pageSize: PAGE_SIZE });
  }
  return { rows, complete: false };
}

export async function getPaged<T>(
  token: string,
  path: string,
  params: Record<string, string | number>,
  accountExternalId?: string
): Promise<T[]> {
  return (await getList<T>(token, path, params, { accountExternalId })).rows;
}

/** Always exact days: Meta's own "last 30 days" leaves today out. */
export function insightDateParams({
  since,
  until,
}: {
  since: string;
  until: string;
}): Record<string, string> {
  return { time_range: JSON.stringify({ since, until }) };
}

export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
) {
  if (items.length === 0) return [] as R[];
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}
