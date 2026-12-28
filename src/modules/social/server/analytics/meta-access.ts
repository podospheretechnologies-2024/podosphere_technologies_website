import 'server-only';
import { createHash } from 'node:crypto';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { INSIGHTS_KIND, MAIN_DAILY_METRICS } from '../../config/daily-metrics';
import type { MetaAccess, MetaAccessReason } from '../../types/analytics';
import { graphGet } from '../integrations/providers/meta/graph-client';
import { graphErrorText } from './insight-rows';

const CACHE_SECONDS = 60 * 60;
/** No answer is remembered too, so a page that is opened again doesn't wait again. */
const FAILURE_CACHE_SECONDS = 5 * 60;
/** The page waits this long for all its channels, so a slow Meta or Redis counts as no answer. */
const TOKEN_CHECK_TIMEOUT_MS = 5_000;
const TOKEN_CHECKS_AT_ONCE = 4;
/** Meta shows an Instagram audience only from this many followers up. */
const MIN_FOLLOWERS = 100;

/** What Meta wants for insights, see the Instagram and Facebook Page insights docs. */
const NEEDED_SCOPES: Record<string, string[]> = {
  instagram: ['instagram_basic', 'instagram_manage_insights', 'pages_read_engagement'],
  facebook: ['read_insights', 'pages_read_engagement'],
};
/** One of these is needed too when the person got the Page through a Business Manager. */
const ADS_SCOPES = ['ads_read', 'ads_management'];

export interface MetaAccessIntegration {
  id: string;
  providerIdentifier: string;
  internalId: string;
  accessToken: string;
  refreshNeeded: boolean;
  additionalSettings?: unknown;
}

interface DebugToken {
  data?: {
    is_valid?: boolean;
    scopes?: string[];
    /** With `target_ids` the scope was approved for these Pages and accounts only. */
    granular_scopes?: { scope: string; target_ids?: string[] }[];
  };
}

interface TokenCheck {
  valid: boolean;
  scopes: string[];
}

async function askMeta(integration: MetaAccessIntegration, token: string): Promise<TokenCheck> {
  const env = getServerEnv();
  const { META_APP_ID: appId, META_APP_SECRET: appSecret } = env;
  if (!appId || !appSecret) throw new Error('The Meta app is not configured');

  const { data } = await graphGet<DebugToken>(
    { version: env.META_GRAPH_VERSION, appSecret },
    'debug_token',
    `${appId}|${appSecret}`,
    { input_token: token }
  );
  if (!data || typeof data.is_valid !== 'boolean') throw new Error('Meta sent no token details');

  const settings = integration.additionalSettings as
    { facebookPageId?: unknown } | null | undefined;
  const own = [integration.internalId, String(settings?.facebookPageId ?? '')];
  const elsewhere = new Set(
    (data.granular_scopes ?? [])
      .filter(({ target_ids: ids }) => ids?.length && !ids.some((id) => own.includes(id)))
      .map(({ scope }) => scope)
  );
  return {
    valid: data.is_valid,
    scopes: (data.scopes ?? []).filter((scope) => !elsewhere.has(scope)),
  };
}

async function cachedCheck(
  integration: MetaAccessIntegration,
  token: string,
  key: string,
  force: boolean
): Promise<TokenCheck | null> {
  const cached = force ? null : await redis.get(key).catch(() => null);
  if (cached) return JSON.parse(cached) as TokenCheck | null;

  const check = await askMeta(integration, token);
  // Not waited for: the answer is there already.
  void redis.set(key, JSON.stringify(check), 'EX', CACHE_SECONDS).catch(() => null);
  return check;
}

/** Null when Meta can't tell: unknown is not the same as missing. */
async function checkToken(
  integration: MetaAccessIntegration,
  force: boolean,
  timeoutMs: number
): Promise<TokenCheck | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let key: string | undefined;
  try {
    const token = decrypt(integration.accessToken);
    // The token's hash is part of the key, so a reconnected channel is checked at once.
    const hash = createHash('sha256').update(token).digest('hex').slice(0, 16);
    key = `meta-access:${integration.id}:${hash}`;
    return await Promise.race([
      cachedCheck(integration, token, key, force),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('No answer in time')), timeoutMs);
      }),
    ]);
  } catch (error) {
    console.warn(`[meta-access] ${integration.id}: ${graphErrorText(error)}`);
    // NX: a real answer that is saved already stays.
    if (key) void redis.set(key, 'null', 'EX', FAILURE_CACHE_SECONDS, 'NX').catch(() => null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A few at a time; a channel whose turn doesn't come in time stays unknown. */
async function checkTokens(
  integrations: MetaAccessIntegration[],
  force: boolean
): Promise<Map<string, TokenCheck | null>> {
  const checks = new Map<string, TokenCheck | null>();
  const queue = [...integrations];
  const deadline = Date.now() + TOKEN_CHECK_TIMEOUT_MS;
  const work = async () => {
    while (queue.length > 0 && Date.now() < deadline) {
      const integration = queue.shift()!;
      checks.set(integration.id, await checkToken(integration, force, deadline - Date.now()));
    }
  };
  await Promise.all(Array.from({ length: TOKEN_CHECKS_AT_ONCE }, work));
  return checks;
}

function saysNoPermission(error: string | null): boolean {
  return Boolean(error && /permission|\(#(10|200)\)/i.test(error) && !/not enough/i.test(error));
}

interface SavedState {
  lastError: string | null;
  lastSuccessAt: Date | null;
  failures: number;
  followers: number | null;
  /** Main numbers were saved at some time, also before the sync noted its runs. */
  hasNumbers: boolean;
}

async function loadStates(ids: string[]): Promise<Map<string, SavedState>> {
  const ofChannels = { integrationId: { in: ids } };
  const [states, followers, numbers] = await Promise.all([
    prisma.socialSyncState.findMany({
      where: { ...ofChannels, kind: INSIGHTS_KIND },
      select: { integrationId: true, lastError: true, lastSuccessAt: true, failures: true },
    }),
    prisma.socialInsightDaily.findMany({
      where: { ...ofChannels, metric: 'followers' },
      orderBy: { date: 'desc' },
      distinct: ['integrationId'],
      select: { integrationId: true, value: true },
    }),
    prisma.socialInsightDaily.groupBy({
      by: ['integrationId'],
      where: { ...ofChannels, metric: { in: [...MAIN_DAILY_METRICS] } },
    }),
  ]);
  return new Map(
    ids.map((id) => {
      const state = states.find((row) => row.integrationId === id);
      const latest = followers.find((row) => row.integrationId === id);
      return [
        id,
        {
          lastError: state?.lastError ? graphErrorText(state.lastError) : null,
          lastSuccessAt: state?.lastSuccessAt ?? null,
          failures: state?.failures ?? 0,
          followers: latest ? Number(latest.value) : null,
          hasNumbers:
            Boolean(state?.lastSuccessAt) || numbers.some((row) => row.integrationId === id),
        },
      ];
    })
  );
}

function describeAccess(
  integration: MetaAccessIntegration,
  state: SavedState | undefined,
  token: TokenCheck | null
): MetaAccess {
  const lastError = state?.lastError ?? null;
  const hasNumbers = state?.hasNumbers ?? false;
  const isInstagram = integration.providerIdentifier === 'instagram';

  const tokenValid = !integration.refreshNeeded && (token?.valid ?? true);
  const missing =
    token?.valid === true
      ? (NEEDED_SCOPES[integration.providerIdentifier] ?? []).filter(
          (scope) => !token.scopes.includes(scope)
        )
      : [];
  const refused = saysNoPermission(lastError);
  // One refusal after good days is no reason to ask for a reconnect.
  const refusedForLong = refused && !(hasNumbers && (state?.failures ?? 0) < 2);
  if (
    token?.valid &&
    refusedForLong &&
    isInstagram &&
    !ADS_SCOPES.some((scope) => token.scopes.includes(scope))
  ) {
    missing.push('ads_read');
  }

  const followers = state?.followers ?? null;
  const small = isInstagram && followers !== null && followers < MIN_FOLLOWERS;

  // With every permission approved now, the saved refusal is from before the reconnect.
  const permissionMissing = missing.length > 0 || (refusedForLong && !token);
  let reason: MetaAccessReason = 'ok';
  if (!tokenValid) reason = 'token';
  else if (!numbersArrive(state) && permissionMissing) reason = 'permission';
  else if (small) reason = 'small_account';
  else if (!hasNumbers) reason = 'waiting';

  return {
    tokenValid,
    missing,
    lastInsightError: lastError,
    lastInsightSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
    reason,
  };
}

function numbersArrive(state: SavedState | undefined): boolean {
  return Boolean(state?.lastSuccessAt) && !state?.lastError;
}

/**
 * Why Facebook or Instagram channels miss their numbers, by channel id. Meta is asked only when
 * something looks wrong, or with `force`; the answer holds permission names, never the token. Never
 * throws. The channels must come from a scoped lookup.
 */
export async function checkMetaAccessOf(
  integrations: MetaAccessIntegration[],
  { force = false }: { force?: boolean } = {}
): Promise<Map<string, MetaAccess>> {
  const states = await loadStates(integrations.map(({ id }) => id)).catch((error) => {
    console.warn(`[meta-access] ${graphErrorText(error)}`);
    return new Map<string, SavedState>();
  });
  const tokens = await checkTokens(
    // A channel marked for a reconnect is not synced until then, whatever Meta says about its token.
    integrations.filter(
      ({ id, refreshNeeded }) => !refreshNeeded && (force || !numbersArrive(states.get(id)))
    ),
    force
  );
  return new Map(
    integrations.map((integration) => [
      integration.id,
      describeAccess(integration, states.get(integration.id), tokens.get(integration.id) ?? null),
    ])
  );
}

export async function checkMetaAccess(
  integration: MetaAccessIntegration,
  options?: { force?: boolean }
): Promise<MetaAccess> {
  return (await checkMetaAccessOf([integration], options)).get(integration.id)!;
}
