import 'server-only';
import { createHash } from 'node:crypto';
import { after } from 'next/server';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { INSIGHTS_KIND, MAIN_DAILY_METRICS } from '../../config/daily-metrics';
import type { MetaAccess, MetaAccessReason } from '../../types/analytics';
import { graphGet } from '../integrations/providers/meta/graph-client';
import { forgetSaved, readSaved, refreshSaved, type SavedRef } from '../saved-answers/saved-answer';
import { graphErrorText } from './insight-rows';

/** The "Check again" button waits this long, and so does one check of the daily job. */
const CHECK_TIMEOUT_MS = 5_000;
const JOB_TIMEOUT_MS = 5 * 60_000;
const CHECKS_AT_ONCE = 4;
/** The daily job asks once a day; a page asks itself only when that did not happen. */
const ASK_AGAIN_AFTER_MS = 48 * 60 * 60_000;
const RETRY_AFTER_MS = 5 * 60_000;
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
  organizationId: string;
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

/** One row per token (its hash), so a reconnected channel never shows the answer about the old one. */
function checkRef(integration: MetaAccessIntegration): { ref: SavedRef; token: string } {
  const token = decrypt(integration.accessToken);
  const { id: accountId, organizationId } = integration;
  const key = createHash('sha256').update(token).digest('hex').slice(0, 16);
  return {
    ref: { organizationId, provider: 'meta_pages', accountId, kind: 'token_check', key },
    token,
  };
}

/** Asks Meta and saves the answer. Null when Meta can't tell: unknown is not the same as missing. */
async function askAndSave(
  integration: MetaAccessIntegration,
  { timeoutMs, minGapMs = 0 }: { timeoutMs: number; minGapMs?: number }
): Promise<TokenCheck | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const inTime = <T>(answer: Promise<T>) =>
    Promise.race([
      answer,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('No answer in time')), timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
  try {
    const { ref, token } = checkRef(integration);
    let live: TokenCheck | null = null;
    // The reason is saved too, so it goes through graphErrorText: Meta may repeat the token.
    const load = async () => {
      try {
        return (live = await inTime(askMeta(integration, token)));
      } catch (error) {
        throw new Error(graphErrorText(error));
      }
    };
    const { ran, error } = await refreshSaved(ref, load, { minGapMs, lockMs: 60_000 });
    if (live) return live;
    if (error) throw error;
    // Somebody else is asking right now, or the last try is too young to ask again.
    return ran || minGapMs > 0 ? null : await inTime(askMeta(integration, token));
  } catch (error) {
    console.warn(`[meta-access] ${integration.id}: ${graphErrorText(error)}`);
    return null;
  }
}

/** A few at a time; a channel whose turn doesn't come in time stays unknown. */
async function askAll(
  integrations: MetaAccessIntegration[],
  options: { totalMs: number; minGapMs?: number }
): Promise<Map<string, TokenCheck | null>> {
  const checks = new Map<string, TokenCheck | null>();
  const queue = [...integrations];
  const deadline = Date.now() + options.totalMs;
  const work = async () => {
    while (queue.length > 0 && Date.now() < deadline) {
      const integration = queue.shift()!;
      const timeoutMs = Math.min(CHECK_TIMEOUT_MS, deadline - Date.now());
      const { minGapMs } = options;
      checks.set(integration.id, await askAndSave(integration, { timeoutMs, minGapMs }));
    }
  };
  await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, work));
  return checks;
}

/**
 * The saved answers. What was never read, or not for two days, is asked for after the response.
 * `asking`: channels whose first answer is not there yet; a try that failed ends that.
 */
async function savedChecks(
  integrations: MetaAccessIntegration[],
  later: (run: () => Promise<void>) => void
): Promise<{ checks: Map<string, TokenCheck | null>; asking: Set<string> }> {
  const checks = new Map<string, TokenCheck | null>();
  const asking = new Set<string>();
  const old: MetaAccessIntegration[] = [];
  await Promise.all(
    integrations.map(async (integration) => {
      try {
        const saved = await readSaved<TokenCheck>(checkRef(integration).ref, { opened: true });
        checks.set(integration.id, saved.payload);
        if (saved.payload === null && saved.error === null) asking.add(integration.id);
        if (!saved.readAt || Date.now() - saved.readAt.getTime() > ASK_AGAIN_AFTER_MS) {
          old.push(integration);
        }
      } catch (error) {
        console.warn(`[meta-access] ${integration.id}: ${graphErrorText(error)}`);
      }
    })
  );
  if (old.length > 0) {
    later(async () => {
      await askAll(old, { totalMs: JOB_TIMEOUT_MS, minGapMs: RETRY_AFTER_MS });
    });
  }
  return { checks, asking };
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
  token: TokenCheck | null,
  asking: boolean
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
  else if (!numbersArrive(state) && permissionMissing) reason = asking ? 'checking' : 'permission';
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

/** A channel marked for a reconnect is not synced until then, whatever Meta says about its token. */
function needsCheck(
  { id, refreshNeeded }: MetaAccessIntegration,
  states: Map<string, SavedState>
): boolean {
  return !refreshNeeded && !numbersArrive(states.get(id));
}

/**
 * Why Facebook or Instagram channels miss their numbers, by channel id, from our database: the daily
 * job asked Meta. With `force` Meta is asked now. The answer holds permission names, never the token.
 * Never throws. The channels must come from a scoped lookup.
 */
export async function checkMetaAccessOf(
  integrations: MetaAccessIntegration[],
  {
    force = false,
    later = after,
  }: { force?: boolean; later?: (run: () => Promise<void>) => void } = {}
): Promise<Map<string, MetaAccess>> {
  const states = await loadStates(integrations.map(({ id }) => id)).catch((error) => {
    console.warn(`[meta-access] ${graphErrorText(error)}`);
    return new Map<string, SavedState>();
  });
  const { checks, asking } = force
    ? {
        checks: await askAll(
          integrations.filter(({ refreshNeeded }) => !refreshNeeded),
          { totalMs: CHECK_TIMEOUT_MS }
        ),
        asking: new Set<string>(),
      }
    : await savedChecks(
        integrations.filter((integration) => needsCheck(integration, states)),
        later
      );
  return new Map(
    integrations.map((integration) => [
      integration.id,
      describeAccess(
        integration,
        states.get(integration.id),
        checks.get(integration.id) ?? null,
        asking.has(integration.id)
      ),
    ])
  );
}

export async function checkMetaAccess(
  integration: MetaAccessIntegration,
  options?: { force?: boolean }
): Promise<MetaAccess> {
  return (await checkMetaAccessOf([integration], options)).get(integration.id)!;
}

/**
 * For the end of the daily numbers job: asks Meta about every channel whose numbers do not arrive and
 * saves the answers for the Audience page.
 */
export async function saveMetaAccess(integrations: MetaAccessIntegration[]): Promise<void> {
  if (integrations.length === 0) return;
  const states = await loadStates(integrations.map(({ id }) => id));
  const waiting = integrations.filter((integration) => needsCheck(integration, states));
  await askAll(waiting, { totalMs: JOB_TIMEOUT_MS });
}

/**
 * After a reconnect. Meta can give the same token again with more permissions, so the old answers go
 * first. Never throws.
 */
export async function renewMetaAccess(integration: MetaAccessIntegration): Promise<void> {
  try {
    await forgetSaved('meta_pages', [integration.id]);
    await askAndSave(integration, { timeoutMs: CHECK_TIMEOUT_MS });
  } catch (error) {
    console.warn(`[meta-access] ${integration.id}: ${graphErrorText(error)}`);
  }
}
