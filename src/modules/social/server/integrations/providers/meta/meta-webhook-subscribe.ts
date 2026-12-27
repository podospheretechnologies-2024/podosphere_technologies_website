import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { decrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import type { Prisma } from '@/generated/prisma/client';
import type { WebhookTargetResult } from '../../../../types/meta-events';

/** Page webhook fields ingested by POST /api/webhooks/meta → inboxService.ingestPageWebhook. */
export const PAGE_WEBHOOK_FIELDS = ['feed', 'messages', 'leadgen'] as const;

/** Instagram webhook fields ingested by the same callback (object=instagram). */
export const INSTAGRAM_WEBHOOK_FIELDS = ['comments', 'messages'] as const;

/**
 * Further Page fields, for meta-events. Meta refuses a whole call when it refuses one field, so
 * fields that need the same permission stand together and a refused group can be left out.
 */
const PAGE_EXTRA_FIELDS = [
  ['mention'],
  ['ratings'],
  ['messaging_postbacks', 'messaging_referrals'],
  ['message_reactions'],
  ['message_reads', 'message_deliveries'],
  ['message_edits'],
  ['leadgen_update'],
];

const INSTAGRAM_EXTRA_FIELDS = [
  ['mentions'],
  ['live_comments'],
  ['message_reactions'],
  ['messaging_postbacks', 'messaging_referral'],
  ['messaging_seen'],
  ['story_insights'],
];

const AD_ACCOUNT_FIELDS = [
  ['with_issues_ad_objects', 'in_process_ad_objects'],
  ['effective_status'],
  ['ad_recommendations'],
  ['creative_fatigue'],
];

/** `social_sync_states.kind` of a Page's last subscribe; its cursor holds the field lists. */
const WEBHOOK_STATE_KIND = 'webhooks';
const CALL_TIMEOUT_MS = 15_000;
const AD_ACCOUNTS_AT_ONCE = 5;
/** More named fields than this is Meta listing what it knows, not what it refused. */
const MAX_NAMED_FIELDS = 3;
/** Dead token, rate limit, or trouble at Meta: leaving fields out does not help. */
const NOT_ABOUT_FIELDS = new Set([1, 2, 4, 17, 32, 102, 190, 613]);

export type SubscribeResult = WebhookTargetResult;

type GraphErrorBody = { error?: { message?: string; code?: number } };

type Refusal = { ok: false; detail: string; aboutFields: boolean };
type CallResult = { ok: true; body: unknown } | Refusal;

/** One call about subscriptions. Never throws, and keeps the token out of what it returns. */
async function call(url: string, token: string, init: RequestInit = {}): Promise<CallResult> {
  const clean = (text: string) => (token ? text.replaceAll(token, '[token]') : text);
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, body };
    const { error } = (body ?? {}) as GraphErrorBody;
    return {
      ok: false,
      detail: clean(error?.message ?? `HTTP ${response.status}`),
      aboutFields: response.status < 500 && !NOT_ABOUT_FIELDS.has(error?.code ?? 0),
    };
  } catch (error) {
    const detail = clean(error instanceof Error ? error.message : 'Meta could not be reached');
    return { ok: false, detail, aboutFields: false };
  }
}

type CurrentFields = { ok: true; fields: string[] } | Refusal;

/** The fields that `matches` has now. Meta gives them as names, or as objects with a name. */
async function readCurrentFields(
  url: string,
  token: string,
  list: 'subscribed_fields' | 'fields',
  matches: (item: Record<string, unknown>) => boolean
): Promise<CurrentFields> {
  const result = await call(url, token, { headers: { Authorization: `Bearer ${token}` } });
  if (!result.ok) return result;
  const { data } = (result.body ?? {}) as { data?: Record<string, unknown>[] };
  const lists = (data ?? []).filter(matches).map((item) => item[list]);
  if (!lists.every(Array.isArray)) {
    return { ok: false, detail: 'Meta did not say which fields are on now', aboutFields: false };
  }
  return {
    ok: true,
    fields: lists
      .flat()
      .map((field) => (typeof field === 'string' ? field : (field as { name?: unknown })?.name))
      .filter((name): name is string => typeof name === 'string'),
  };
}

/**
 * Subscribes to `core` and as many of the `extras` as Meta allows. Each call replaces the whole
 * list, so every call also holds the fields that are there now: some may be set by hand, or with
 * a login that has more permissions. A refused call changes nothing at Meta. Fields are only left
 * out when Meta refuses them, never because of a time-out or a rate limit.
 */
async function subscribeFields(
  target: string,
  core: readonly string[],
  extras: string[][],
  readCurrent: () => Promise<CurrentFields>,
  send: (fields: string[]) => Promise<CallResult>
): Promise<SubscribeResult> {
  const wantedFields = [...core, ...extras.flat()];
  const now = await readCurrent();
  // Not knowing what is there, a new list could only make it worse.
  if (!now.ok) return { ok: false, target, detail: now.detail };
  const current = now.fields;
  const done = (accepted: string[]): SubscribeResult => ({
    ok: true,
    target,
    detail: `fields=${accepted.join(',')}`,
    accepted,
    refused: wantedFields.filter((field) => !accepted.includes(field)),
  });
  const failed = (detail: string): SubscribeResult => ({ ...done(current), ok: false, detail });

  const base = [...new Set([...core, ...current])];
  let groups = extras
    .map((group) => group.filter((field) => !base.includes(field)))
    .filter((group) => group.length > 0);
  const missing = groups.flat();

  let result = await send([...base, ...missing]);
  if (result.ok) return done([...base, ...missing]);

  if (result.aboutFields) {
    // Often the message names the field: "To subscribe to the message_reads field, ...".
    const { detail } = result;
    const named = missing.filter((field) => new RegExp(`\\b${field}\\b`).test(detail));
    if (named.length > 0 && named.length <= MAX_NAMED_FIELDS) {
      groups = groups
        .map((group) => group.filter((field) => !named.includes(field)))
        .filter((group) => group.length > 0);
      const rest = [...base, ...groups.flat()];
      if (groups.length > 0) {
        result = await send(rest);
        if (result.ok) return done(rest);
      }
    }
  }

  let accepted: string[] | null = null;
  for (const group of groups) {
    if (!result.ok && !result.aboutFields) break;
    const wanted: string[] = [...(accepted ?? base), ...group];
    result = await send(wanted);
    if (result.ok) accepted = wanted;
  }
  if (accepted) return done(accepted);
  // Without extra fields: only when Meta refused those, and there is something else to ask for.
  if (!result.ok && result.aboutFields && missing.length > 0 && base.length > 0) {
    result = await send(base);
    if (result.ok) return done(base);
  }
  return failed(result.ok ? 'refused' : result.detail);
}

/** Keeps what Meta took and refused with the channel. Never throws. */
async function saveWebhookState(
  channel: { id: string; organizationId: string },
  result: SubscribeResult
): Promise<void> {
  const now = new Date();
  const { accepted, refused = [] } = result;
  // Refused extra fields are no sync error; no messages, comments and leads is one.
  const works = PAGE_WEBHOOK_FIELDS.every((field) => accepted?.includes(field));
  const state = {
    ...(accepted ? { cursor: JSON.stringify({ accepted, refused }) } : {}),
    lastRunAt: now,
    lastError: works ? null : (result.detail ?? 'refused').slice(0, 500),
    ...(result.ok ? { lastSuccessAt: now } : {}),
  };
  const key = { integrationId: channel.id, kind: WEBHOOK_STATE_KIND };
  try {
    await prisma.socialSyncState.upsert({
      where: { integrationId_kind: key },
      update: state,
      create: { organizationId: channel.organizationId, ...key, ...state },
    });
  } catch (error) {
    console.error('[meta] could not save the webhook state', error);
  }
}

function graphVersion(): string {
  return getServerEnv().META_GRAPH_VERSION;
}

async function appAccessToken(): Promise<string | null> {
  const { META_APP_ID, META_APP_SECRET } = getServerEnv();
  if (!META_APP_ID || !META_APP_SECRET) {
    return null;
  }
  const res = await fetch(
    `https://graph.facebook.com/oauth/access_token?client_id=${META_APP_ID}&client_secret=${META_APP_SECRET}&grant_type=client_credentials`
  );
  if (!res.ok) {
    return null;
  }
  const json = (await res.json()) as { access_token?: string };
  return json.access_token ?? null;
}

/**
 * App-level webhook subscriptions (Meta App Dashboard equivalent via Graph).
 * Points page + Instagram objects at `/api/webhooks/meta`. Missing env → graceful failure.
 */
export async function subscribeAppPageAndInstagramWebhooks(): Promise<SubscribeResult[]> {
  const env = getServerEnv();
  const url = `${env.APP_URL.replace(/\/$/, '')}/api/webhooks/meta`;

  if (!env.META_APP_ID || !env.META_APP_SECRET || !env.META_WEBHOOK_VERIFY_TOKEN) {
    return [
      {
        ok: false,
        target: 'app',
        detail: 'META_APP_ID, META_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN are required',
      },
    ];
  }

  const token = await appAccessToken();
  if (!token) {
    return [{ ok: false, target: 'app', detail: 'Could not obtain Meta app access token' }];
  }

  const objects: { object: string; core: readonly string[]; extras: string[][] }[] = [
    { object: 'page', core: PAGE_WEBHOOK_FIELDS, extras: PAGE_EXTRA_FIELDS },
    { object: 'instagram', core: INSTAGRAM_WEBHOOK_FIELDS, extras: INSTAGRAM_EXTRA_FIELDS },
    { object: 'ad_account', core: [], extras: AD_ACCOUNT_FIELDS },
  ];

  const subscriptions = `https://graph.facebook.com/${graphVersion()}/${env.META_APP_ID}/subscriptions`;
  const results: SubscribeResult[] = [];
  for (const { object, core, extras } of objects) {
    results.push(
      await subscribeFields(
        `app:${object}`,
        core,
        extras,
        () => readCurrentFields(subscriptions, token, 'fields', (item) => item.object === object),
        (fields) =>
          call(subscriptions, token, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
              object,
              callback_url: url,
              verify_token: env.META_WEBHOOK_VERIFY_TOKEN ?? '',
              fields: fields.join(','),
            }),
          })
      )
    );
  }
  return results;
}

/**
 * Per-Page `/{page-id}/subscribed_apps` so Meta delivers feed/messages/leadgen, and the extra
 * fields it allows, to the app. Uses the Page access token. Does not throw.
 */
export function subscribePageApps(
  pageId: string,
  pageAccessToken: string
): Promise<SubscribeResult> {
  const url = `https://graph.facebook.com/${graphVersion()}/${pageId}/subscribed_apps`;
  const appId = getServerEnv().META_APP_ID;
  return subscribeFields(
    `page:${pageId}`,
    PAGE_WEBHOOK_FIELDS,
    PAGE_EXTRA_FIELDS,
    () =>
      readCurrentFields(
        url,
        pageAccessToken,
        'subscribed_fields',
        (item) => !appId || !item.id || item.id === appId
      ),
    (fields) =>
      call(url, pageAccessToken, {
        method: 'POST',
        body: new URLSearchParams({
          subscribed_fields: fields.join(','),
          access_token: pageAccessToken,
        }),
      })
  );
}

/**
 * Lets the app receive the notices of one ad account. Which notices is set for the whole app, see
 * AD_ACCOUNT_FIELDS. Does not throw.
 */
export async function subscribeAdAccountApps(
  accountExternalId: string,
  token: string
): Promise<SubscribeResult> {
  const target = `ads:${accountExternalId}`;
  const result = await call(
    `https://graph.facebook.com/${graphVersion()}/${accountExternalId}/subscribed_apps`,
    token,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
  );
  return result.ok ? { ok: true, target } : { ok: false, target, detail: result.detail };
}

/** The ad accounts matching `where` that have a working token. Failures are results, never thrown. */
async function subscribeAdAccounts(where: Prisma.AdAccountWhereInput): Promise<SubscribeResult[]> {
  const accounts = await prisma.adAccount.findMany({
    where: { ...where, accessTokenEncrypted: { not: null }, refreshNeeded: false },
    select: { externalId: true, accessTokenEncrypted: true },
  });
  const subscribe = async (account: (typeof accounts)[number]): Promise<SubscribeResult> => {
    let token: string;
    try {
      token = decrypt(account.accessTokenEncrypted ?? '');
    } catch {
      const target = `ads:${account.externalId}`;
      return { ok: false, target, detail: 'Could not decrypt the ad account token' };
    }
    return subscribeAdAccountApps(account.externalId, token);
  };
  const results: SubscribeResult[] = [];
  for (let start = 0; start < accounts.length; start += AD_ACCOUNTS_AT_ONCE) {
    const some = accounts.slice(start, start + AD_ACCOUNTS_AT_ONCE);
    results.push(...(await Promise.all(some.map(subscribe))));
  }
  return results;
}

export function subscribeScopedAdAccounts(scope: ClientScope): Promise<SubscribeResult[]> {
  return subscribeAdAccounts(scopeWhere(scope));
}

/** Best-effort after ad accounts are connected; never throws into the connect. */
export async function trySubscribeAdAccountsAfterConnect(
  organizationId: string,
  externalIds: string[]
): Promise<void> {
  try {
    const where = { organizationId, externalId: { in: externalIds } };
    for (const { ok, target, detail } of await subscribeAdAccounts(where)) {
      if (!ok) console.warn(`[meta] no ad notices for ${target}: ${detail}`);
    }
  } catch (error) {
    console.error('[meta] could not subscribe the ad accounts', error);
  }
}

function pageIdForIntegration(integration: {
  providerIdentifier: string;
  internalId: string;
  additionalSettings: unknown;
}): string | null {
  if (integration.providerIdentifier === 'facebook') {
    return integration.internalId;
  }
  if (integration.providerIdentifier === 'instagram') {
    const settings = integration.additionalSettings as { facebookPageId?: string } | null;
    return settings?.facebookPageId ?? null;
  }
  return null;
}

/**
 * Subscribe every Facebook Page (and Instagram-linked Page) in the client scope.
 * Safe without live tokens in CI: each failure is recorded, never thrown.
 */
export async function subscribeScopedMetaPages(scope: ClientScope): Promise<SubscribeResult[]> {
  const integrations = await prisma.socialIntegration.findMany({
    where: {
      ...scopeWhere(scope),
      deletedAt: null,
      providerIdentifier: { in: ['facebook', 'instagram'] },
    },
    // One call per Page, with the best token: a Facebook login has more permissions than an
    // Instagram login of the same Page.
    orderBy: [{ refreshNeeded: 'asc' }, { providerIdentifier: 'asc' }],
  });

  const results: SubscribeResult[] = [];
  const seenPages = new Set<string>();

  for (const integration of integrations) {
    const pageId = pageIdForIntegration(integration);
    if (!pageId || seenPages.has(pageId)) {
      continue;
    }
    seenPages.add(pageId);
    let token: string;
    try {
      token = decrypt(integration.accessToken);
    } catch {
      results.push({ ok: false, target: `page:${pageId}`, detail: 'Could not decrypt page token' });
      continue;
    }
    const result = await subscribePageApps(pageId, token);
    await saveWebhookState(integration, result);
    results.push(result);
  }

  if (results.length === 0) {
    results.push({
      ok: false,
      target: 'pages',
      detail: 'No Facebook or Instagram channels in this workspace to subscribe',
    });
  }

  return results;
}

/**
 * Per-Page `DELETE /{page-id}/subscribed_apps` so Meta stops delivering webhooks for this app.
 * Uses the Page access token. Does not throw — returns ok:false on Graph/network errors.
 */
export async function unsubscribePageApps(
  pageId: string,
  pageAccessToken: string
): Promise<SubscribeResult> {
  const target = `page:${pageId}`;
  const params = new URLSearchParams({ access_token: pageAccessToken });
  const result = await call(
    `https://graph.facebook.com/${graphVersion()}/${pageId}/subscribed_apps?${params}`,
    pageAccessToken,
    { method: 'DELETE' }
  );
  return result.ok
    ? { ok: true, target, detail: 'unsubscribed' }
    : { ok: false, target, detail: result.detail };
}

/** Best-effort subscribe after a Page/IG connect; never throws into the OAuth callback. */
export async function trySubscribePageAfterConnect(
  pageId: string | null | undefined,
  pageAccessToken: string | null | undefined,
  channel: { id: string; organizationId: string }
): Promise<void> {
  if (!pageId || !pageAccessToken) {
    return;
  }
  try {
    // An Instagram login may use fewer fields than the Facebook login of the same Page, and the
    // last call counts, so the Facebook one is used when there is one.
    const page = await prisma.socialIntegration.findFirst({
      where: {
        organizationId: channel.organizationId,
        providerIdentifier: 'facebook',
        internalId: pageId,
        deletedAt: null,
        refreshNeeded: false,
      },
      select: { id: true, organizationId: true, accessToken: true },
    });
    let used = channel;
    let result: SubscribeResult | null = null;
    if (page && page.id !== channel.id) {
      used = page;
      result = await subscribePageApps(pageId, decrypt(page.accessToken));
    }
    if (!result?.ok) {
      used = channel;
      result = await subscribePageApps(pageId, pageAccessToken);
    }
    await saveWebhookState(used, result);
    if (!result.ok) {
      console.warn(`[meta] subscribed_apps failed for ${pageId}: ${result.detail}`);
    }
  } catch (error) {
    console.error(`[meta] could not subscribe ${pageId}`, error);
  }
}

/** Best-effort unsubscribe before a Page/IG disconnect; never throws. */
export async function tryUnsubscribePageBeforeDisconnect(
  pageId: string | null | undefined,
  pageAccessToken: string | null | undefined
): Promise<void> {
  if (!pageId || !pageAccessToken) {
    return;
  }
  const result = await unsubscribePageApps(pageId, pageAccessToken);
  if (!result.ok) {
    console.warn(`[meta] unsubscribe subscribed_apps failed for ${pageId}: ${result.detail}`);
  }
}
