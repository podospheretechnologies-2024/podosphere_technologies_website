import 'server-only';
import { createHash } from 'node:crypto';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import type { MetaAccess, MetaAccessReason } from '../../types/analytics';
import { graphGet } from '../integrations/providers/meta/graph-client';
import { graphErrorText } from './insight-rows';

const CACHE_SECONDS = 60 * 60;
/** The page waits for this, so a slow answer from Meta or Redis counts as no answer. */
const TOKEN_CHECK_TIMEOUT_MS = 5_000;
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

async function cachedCheck(integration: MetaAccessIntegration, force: boolean) {
  const token = decrypt(integration.accessToken);
  // The token's hash is part of the key, so a reconnected channel is checked at once.
  const hash = createHash('sha256').update(token).digest('hex').slice(0, 16);
  const key = `meta-access:${integration.id}:${hash}`;
  const cached = force ? null : await redis.get(key).catch(() => null);
  if (cached) return JSON.parse(cached) as TokenCheck;

  const check = await askMeta(integration, token);
  // Not waited for: the answer is there already.
  void redis.set(key, JSON.stringify(check), 'EX', CACHE_SECONDS).catch(() => null);
  return check;
}

/** Null when Meta can't tell: unknown is not the same as missing. */
async function checkToken(
  integration: MetaAccessIntegration,
  force: boolean
): Promise<TokenCheck | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      cachedCheck(integration, force),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TOKEN_CHECK_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.warn(`[meta-access] ${integration.id}: ${graphErrorText(error)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function saysNoPermission(error: string | null): boolean {
  return Boolean(error && /permission|\(#(10|200)\)/i.test(error) && !/not enough/i.test(error));
}

/**
 * Why a Facebook or Instagram channel misses its numbers. Meta is asked only when something looks
 * wrong, or with `force`; the answer holds permission names, never the token. Never throws.
 */
export async function checkMetaAccess(
  integration: MetaAccessIntegration,
  { force = false }: { force?: boolean } = {}
): Promise<MetaAccess> {
  const [state, followers] = await Promise.all([
    prisma.socialSyncState.findUnique({
      where: { integrationId_kind: { integrationId: integration.id, kind: 'insights' } },
      select: { lastError: true, lastSuccessAt: true },
    }),
    prisma.socialInsightDaily.findFirst({
      where: { integrationId: integration.id, metric: 'followers' },
      orderBy: { date: 'desc' },
      select: { value: true },
    }),
  ]).catch((error) => {
    console.warn(`[meta-access] ${integration.id}: ${graphErrorText(error)}`);
    return [null, null] as const;
  });

  const lastError = state?.lastError ? graphErrorText(state.lastError) : null;
  const numbersArrive = Boolean(state?.lastSuccessAt) && !lastError;
  // A channel marked for a reconnect is not synced until then, whatever Meta says about its token.
  const skipCheck = integration.refreshNeeded || (numbersArrive && !force);
  const token = skipCheck ? null : await checkToken(integration, force);

  const tokenValid = !integration.refreshNeeded && (token?.valid ?? true);
  const missing =
    token?.valid === true
      ? (NEEDED_SCOPES[integration.providerIdentifier] ?? []).filter(
          (scope) => !token.scopes.includes(scope)
        )
      : [];
  const refused = saysNoPermission(lastError);
  if (
    token?.valid &&
    refused &&
    integration.providerIdentifier === 'instagram' &&
    !ADS_SCOPES.some((scope) => token.scopes.includes(scope))
  ) {
    missing.push('ads_read');
  }

  const small =
    integration.providerIdentifier === 'instagram' &&
    followers !== null &&
    Number(followers.value) < MIN_FOLLOWERS;

  // With every permission approved now, the saved refusal is from before the reconnect.
  const permissionMissing = missing.length > 0 || (refused && !token);
  let reason: MetaAccessReason = 'ok';
  if (!tokenValid) reason = 'token';
  else if (!numbersArrive && permissionMissing) reason = 'permission';
  else if (small) reason = 'small_account';
  else if (!numbersArrive) reason = 'waiting';

  return {
    tokenValid,
    missing,
    lastInsightError: lastError,
    lastInsightSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
    reason,
  };
}
