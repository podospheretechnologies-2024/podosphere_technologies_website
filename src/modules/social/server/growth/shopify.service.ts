import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { decrypt, encrypt, randomToken } from '@/shared/lib/crypto';
import { redis } from '@/shared/lib/redis';
import { getServerEnv } from '@/shared/lib/env';
import { HttpError } from '@/shared/server/http-error';
import { Prisma, type SocialShopifyStore } from '@/generated/prisma/client';
import { SHOPIFY_ORDER_FLOW_TOPICS } from '@/modules/social/config/order-flows';
import type { StoreCustomers } from '@/modules/social/types/store-customers';
import {
  SHOPIFY_ACCESS_CHECKS,
  SHOPIFY_LIVE_EVENT_SCOPES,
  SHOPIFY_PASTE_SCOPES,
  hasShopifyScope,
  type ShopifyAccessGroup,
} from '@/modules/social/config/shopify-scopes';
import {
  ShopifyApiError,
  buildShopifyAuthorizeUrl,
  createWebhook,
  deleteWebhook,
  exchangeAuthorizationCode,
  exchangeClientCredentials,
  verifyShopifyOAuthHmac,
  fetchGrantedScopes,
  fetchOrdersSince,
  fetchShopInfo,
  listWebhooks,
  normalizeShopDomain,
  runShopifyql,
  toShopifyGraphqlWebhookTopic,
  type ShopifyqlTable,
} from './shopify.client';
import {
  bucketOrders,
  dayToDate,
  daysBetween,
  localDay,
  parseBreakdown,
  parseTrafficByDay,
  shiftDay,
  type TrafficDay,
} from './growth-metrics';
import { fetchStoreInsights, insightsDue, type StoreInsights } from './shopify-insights';
import { postSalesRepository } from '../post-sales/post-sales.repository';
import { fetchStoreCustomers } from './shopify-customers';
import { resolveStoreToken, withTokenLock } from './shopify-token';

export { resolveStoreToken } from './shopify-token';

/** read_orders only returns the last 60 days of orders. */
const ORDER_LOOKBACK_DAYS = 60;
const TRAFFIC_BREAKDOWN_DAYS = 30;
const WEBHOOK_STALE_MS = 24 * 60 * 60 * 1000;

/** Scopes for live order / shipping / abandoned-checkout events (Option 1). */
export const LIVE_EVENT_SCOPES = SHOPIFY_LIVE_EVENT_SCOPES;

export type WebhookHealth = 'off' | 'never' | 'ok' | 'stale';

export interface AccessCheckRow {
  key: string;
  label: string;
  group: ShopifyAccessGroup;
  ok: boolean;
  /** False while the dashboard does not read this data yet. */
  inUse: boolean;
  scopes: string[];
  /** The scopes of this row that the store has not granted. */
  missing: string[];
}

export interface ShopifyStoreDto {
  connected: boolean;
  shopDomain: string | null;
  shopName: string | null;
  primaryUrl: string | null;
  currency: string | null;
  timeZone: string | null;
  authMode: string | null;
  scopes: string[];
  missingScopes: string[];
  accessChecks: AccessCheckRow[];
  canEnableLiveEvents: boolean;
  /** False when store was connected with a pasted token only (no client secret for HMAC). */
  hasClientSecret: boolean;
  webhooksEnabled: boolean;
  lastWebhookAt: string | null;
  webhookHealth: WebhookHealth;
  orderFlowsPaused: boolean;
  orderFlowsPausedReason: string | null;
  status: string | null;
  lastError: string | null;
  lastSyncedAt: string | null;
  trafficAvailable: boolean | null;
  trafficError: string | null;
}

const OAUTH_STATE_PREFIX = 'social:shopify-oauth:';
const OAUTH_STATE_TTL_SECONDS = 15 * 60;

/** What we keep between "Connect with Shopify" and Shopify's redirect back. */
interface PendingOAuth {
  organizationId: string;
  customerId: string;
  userId: string;
  shopDomain: string;
  clientId: string;
  clientSecretEncrypted: string;
}

/** Must be listed under "Allowed redirection URL(s)" on the Shopify app version. */
export function shopifyOAuthRedirectUri(): string {
  const base = getServerEnv().APP_URL.replace(/\/$/, '');
  return `${base}/api/social/growth/shopify/oauth/callback`;
}

function webhookCallbackUrl(): string {
  const base = getServerEnv().APP_URL.replace(/\/$/, '');
  return `${base}/api/webhooks/shopify`;
}

function computeWebhookHealth(store: SocialShopifyStore | null): WebhookHealth {
  if (!store?.webhooksEnabled) return 'off';
  if (!store.lastWebhookAt) return 'never';
  return Date.now() - store.lastWebhookAt.getTime() > WEBHOOK_STALE_MS ? 'stale' : 'ok';
}

function toDto(store: SocialShopifyStore | null): ShopifyStoreDto {
  const scopes = store?.scopes ? store.scopes.split(',').map((s) => s.trim()).filter(Boolean) : [];
  const accessChecks: AccessCheckRow[] = SHOPIFY_ACCESS_CHECKS.map((row) => {
    const missing = row.scopes.filter((s) => !hasShopifyScope(scopes, s));
    return {
      key: row.key,
      label: row.label,
      group: row.group,
      inUse: row.inUse,
      scopes: [...row.scopes],
      missing,
      ok: missing.length === 0,
    };
  });
  const missingLive = LIVE_EVENT_SCOPES.filter((s) => !hasShopifyScope(scopes, s));
  const hasSecret = Boolean(store?.clientSecretEncrypted);
  return {
    connected: Boolean(store),
    shopDomain: store?.shopDomain ?? null,
    shopName: store?.shopName ?? null,
    primaryUrl: store?.primaryUrl ?? null,
    currency: store?.currency ?? null,
    timeZone: store?.timeZone ?? null,
    authMode: store?.authMode ?? null,
    scopes,
    missingScopes: store ? SHOPIFY_PASTE_SCOPES.filter((s) => !hasShopifyScope(scopes, s)) : [],
    accessChecks,
    canEnableLiveEvents: Boolean(store) && missingLive.length === 0 && hasSecret,
    hasClientSecret: hasSecret,
    webhooksEnabled: store?.webhooksEnabled ?? false,
    lastWebhookAt: store?.lastWebhookAt?.toISOString() ?? null,
    webhookHealth: computeWebhookHealth(store),
    orderFlowsPaused: store?.orderFlowsPaused ?? false,
    orderFlowsPausedReason: store?.orderFlowsPausedReason ?? null,
    status: store?.status ?? null,
    lastError: store?.lastError ?? null,
    lastSyncedAt: store?.lastSyncedAt?.toISOString() ?? null,
    trafficAvailable: store?.trafficAvailable ?? null,
    trafficError: store?.trafficError ?? null,
  };
}

export interface ConnectInput {
  shopDomain: string;
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
}

export const shopifyService = {
  async get(organizationId: string, customerId: string): Promise<ShopifyStoreDto> {
    const store = await prisma.socialShopifyStore.findFirst({ where: { organizationId, customerId } });
    return toDto(store);
  },

  async connect(organizationId: string, customerId: string, input: ConnectInput): Promise<ShopifyStoreDto> {
    const shopDomain = normalizeShopDomain(input.shopDomain);
    const usingToken = Boolean(input.accessToken?.trim());
    if (!usingToken && !(input.clientId?.trim() && input.clientSecret?.trim())) {
      throw new HttpError(400, 'Paste the Admin API access token, or the client ID and client secret.');
    }

    const taken = await prisma.socialShopifyStore.findFirst({
      where: { shopDomain, NOT: { customerId } },
      select: { id: true },
    });
    if (taken) throw new HttpError(409, 'This store is already connected to another client.');

    let accessToken: string;
    let expiresAt: Date | null = null;
    let grantedScope: string | null = null;
    try {
      if (usingToken) {
        accessToken = input.accessToken!.trim();
      } else {
        const fresh = await exchangeClientCredentials(shopDomain, input.clientId!.trim(), input.clientSecret!.trim());
        accessToken = fresh.accessToken;
        expiresAt = fresh.expiresAt;
        grantedScope = fresh.scope;
      }
      const shop = await fetchShopInfo(shopDomain, accessToken);
      const scopes = grantedScope ? grantedScope.split(',') : await fetchGrantedScopes(shopDomain, accessToken);
      if (scopes.length && !hasShopifyScope(scopes, 'read_orders')) {
        throw new HttpError(400, 'The app needs the read_orders permission. Add it in the app settings, reinstall, then connect again.');
      }

      const data = {
        organizationId,
        customerId,
        shopDomain,
        shopName: shop.name,
        primaryUrl: shop.primaryUrl,
        currency: shop.currencyCode,
        timeZone: shop.ianaTimezone || 'Asia/Kolkata',
        authMode: usingToken ? 'token' : 'client_credentials',
        accessTokenEncrypted: encrypt(accessToken),
        clientId: usingToken ? null : input.clientId!.trim(),
        clientSecretEncrypted: usingToken ? null : encrypt(input.clientSecret!.trim()),
        tokenExpiresAt: expiresAt,
        refreshTokenEncrypted: null,
        refreshTokenExpiresAt: null,
        scopes: scopes.join(','),
        status: 'active',
        lastError: null,
        trafficAvailable: null,
        trafficError: null,
        // Read again on the first sync: the numbers may belong to another store.
        insights: Prisma.DbNull,
        insightsAt: null,
        postSalesSyncedAt: null,
        postSalesBackfillFrom: null,
        postSalesState: null,
        postSalesError: null,
        // Token-only stores cannot verify webhook HMAC — keep live events off.
        ...(usingToken ? { webhooksEnabled: false as const } : {}),
      };
      await postSalesRepository.dropOtherShops(customerId, shopDomain);
      const store = await prisma.socialShopifyStore.upsert({
        where: { customerId },
        update: data,
        create: data,
      });
      return toDto(store);
    } catch (error) {
      if (error instanceof ShopifyApiError) {
        throw new HttpError(error.isAuthError ? 400 : 502, error.message);
      }
      throw error;
    }
  },

  /**
   * Step 1 of the install-link login ("Connect with Shopify"). Keeps the app keys for a few
   * minutes and returns Shopify's approval page for this store. Nothing is saved on the client
   * until Shopify sends the owner back with a valid code (see `completeOAuth`).
   */
  async startOAuth(
    organizationId: string,
    customerId: string,
    userId: string,
    input: { shopDomain: string; clientId: string; clientSecret: string }
  ): Promise<{ url: string; redirectUri: string }> {
    const shopDomain = normalizeShopDomain(input.shopDomain);
    const clientId = input.clientId.trim();
    const clientSecret = input.clientSecret.trim();
    if (!clientId || !clientSecret) throw new HttpError(400, 'Paste the Client ID and Client secret of the Shopify app.');

    const taken = await prisma.socialShopifyStore.findFirst({
      where: { shopDomain, NOT: { customerId } },
      select: { id: true },
    });
    if (taken) throw new HttpError(409, 'This store is already connected to another client.');

    const redirectUri = shopifyOAuthRedirectUri();
    if (!redirectUri.startsWith('https://') && getServerEnv().NODE_ENV === 'production') {
      throw new HttpError(400, 'APP_URL must be HTTPS in production for the Shopify login.');
    }

    // Asked for only when this client's COD question may cancel orders.
    const cancels = await prisma.socialWhatsAppOrderFlow.findFirst({
      where: { organizationId, customerId, cancelOnNo: true },
      select: { id: true },
    });
    const scopes = cancels ? [...SHOPIFY_PASTE_SCOPES, 'write_orders'] : SHOPIFY_PASTE_SCOPES;

    const state = randomToken(24);
    const pending: PendingOAuth = {
      organizationId,
      customerId,
      userId,
      shopDomain,
      clientId,
      clientSecretEncrypted: encrypt(clientSecret),
    };
    await redis.set(`${OAUTH_STATE_PREFIX}${state}`, JSON.stringify(pending), 'EX', OAUTH_STATE_TTL_SECONDS);

    return {
      url: buildShopifyAuthorizeUrl({ shopDomain, clientId, scopes, redirectUri, state }),
      redirectUri,
    };
  },

  /**
   * Step 2: Shopify sent the owner back to us. Checks the one-time state, the logged-in user,
   * the store and Shopify's signature, then swaps the code for a token and saves the store.
   */
  async completeOAuth(organizationId: string, userId: string, params: URLSearchParams): Promise<{ customerId: string; storeId: string }> {
    const state = params.get('state');
    const code = params.get('code');
    const shop = params.get('shop');
    if (!state || !code || !shop) throw new HttpError(400, 'Shopify sent back an incomplete answer. Press Connect with Shopify again.');

    const raw = await redis.getdel(`${OAUTH_STATE_PREFIX}${state}`);
    if (!raw) throw new HttpError(400, 'This Shopify approval has expired. Press Connect with Shopify again.');
    const pending = JSON.parse(raw) as PendingOAuth;
    if (pending.organizationId !== organizationId || pending.userId !== userId) {
      throw new HttpError(403, 'This Shopify approval was started by another login. Press Connect with Shopify again.');
    }
    if (normalizeShopDomain(shop) !== pending.shopDomain) {
      throw new HttpError(400, 'Shopify answered for a different store than the one you entered.');
    }
    const clientSecret = decrypt(pending.clientSecretEncrypted);
    if (!verifyShopifyOAuthHmac(params, clientSecret)) {
      throw new HttpError(400, 'Could not verify Shopify\'s answer. Check the Client secret, then press Connect with Shopify again.');
    }

    try {
      return await withTokenLock(pending.shopDomain, async () => {
        const fresh = await exchangeAuthorizationCode(pending.shopDomain, pending.clientId, clientSecret, code);
        const shopInfo = await fetchShopInfo(pending.shopDomain, fresh.accessToken);
        const scopes = fresh.scope ? fresh.scope.split(',').map((s) => s.trim()).filter(Boolean) : await fetchGrantedScopes(pending.shopDomain, fresh.accessToken);
        if (scopes.length && !hasShopifyScope(scopes, 'read_orders')) {
          throw new HttpError(400, 'The app needs the read_orders permission. Add it in the app settings, release the version, then connect again.');
        }
        const data = {
          organizationId: pending.organizationId,
          customerId: pending.customerId,
          shopDomain: pending.shopDomain,
          shopName: shopInfo.name,
          primaryUrl: shopInfo.primaryUrl,
          currency: shopInfo.currencyCode,
          timeZone: shopInfo.ianaTimezone || 'Asia/Kolkata',
          authMode: 'oauth',
          accessTokenEncrypted: encrypt(fresh.accessToken),
          clientId: pending.clientId,
          clientSecretEncrypted: pending.clientSecretEncrypted,
          tokenExpiresAt: fresh.expiresAt,
          refreshTokenEncrypted: fresh.refreshToken ? encrypt(fresh.refreshToken) : null,
          refreshTokenExpiresAt: fresh.refreshExpiresAt,
          scopes: scopes.join(','),
          status: 'active',
          lastError: null,
          trafficAvailable: null,
          trafficError: null,
          // Read again on the first sync: the numbers may belong to another store.
          insights: Prisma.DbNull,
          insightsAt: null,
          postSalesSyncedAt: null,
          postSalesBackfillFrom: null,
          postSalesState: null,
          postSalesError: null,
        };
        await postSalesRepository.dropOtherShops(pending.customerId, pending.shopDomain);
        const store = await prisma.socialShopifyStore.upsert({
          where: { customerId: pending.customerId },
          update: data,
          create: data,
        });
        return { customerId: store.customerId, storeId: store.id };
      });
    } catch (error) {
      if (error instanceof ShopifyApiError) {
        throw new HttpError(error.isAuthError ? 400 : 502, error.message);
      }
      throw error;
    }
  },

  async disconnect(organizationId: string, customerId: string): Promise<void> {
    const store = await prisma.socialShopifyStore.findFirst({ where: { organizationId, customerId } });
    if (store?.webhooksEnabled) {
      try {
        await this.disableLiveEvents(organizationId, customerId);
      } catch (error) {
        console.error(`[growth] Shopify webhook cleanup failed for ${store.shopDomain}:`, error);
      }
    }
    await prisma.socialShopifyStore.deleteMany({ where: { organizationId, customerId } });
  },

  /** Re-fetch granted scopes from Shopify and refresh the access ticks. */
  async recheckScopes(organizationId: string, customerId: string): Promise<ShopifyStoreDto> {
    const store = await requireStore(organizationId, customerId);
    try {
      const token = await resolveStoreToken(store);
      const scopes = await fetchGrantedScopes(store.shopDomain, token);
      const updated = await prisma.socialShopifyStore.update({
        where: { id: store.id },
        data: {
          scopes: scopes.join(','),
          status: 'active',
          lastError: null,
        },
      });
      return toDto(updated);
    } catch (error) {
      if (error instanceof ShopifyApiError) {
        throw new HttpError(error.isAuthError ? 400 : 502, error.message);
      }
      throw error;
    }
  },

  /**
   * Registers SHOPIFY_ORDER_FLOW_TOPICS to APP_URL/api/webhooks/shopify.
   * Needs client ID + secret (HMAC verify) and the live-event scopes.
   * Token-only stores must reconnect with client id + secret before enabling.
   */
  async enableLiveEvents(organizationId: string, customerId: string): Promise<ShopifyStoreDto> {
    const store = await requireStore(organizationId, customerId);
    if (!store.clientSecretEncrypted) {
      throw new HttpError(
        400,
        'Live events need the app client secret to verify Shopify signatures. Reconnect with Client ID + secret (not a pasted Admin API access token).'
      );
    }
    const scopes = store.scopes ? store.scopes.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const missing = LIVE_EVENT_SCOPES.filter((s) => !hasShopifyScope(scopes, s));
    if (missing.length) {
      throw new HttpError(
        400,
        `Add these permissions on the Shopify app, reinstall, then Re-check: ${missing.join(', ')}.`
      );
    }

    const callbackUrl = webhookCallbackUrl();
    if (!callbackUrl.startsWith('https://') && getServerEnv().NODE_ENV === 'production') {
      throw new HttpError(400, 'APP_URL must be HTTPS in production for Shopify webhooks.');
    }

    try {
      const token = await resolveStoreToken(store);
      const existing = await listWebhooks(store.shopDomain, token);
      const wanted = new Set(SHOPIFY_ORDER_FLOW_TOPICS.map((t) => toShopifyGraphqlWebhookTopic(t)));

      const created: string[] = [];
      const failures: string[] = [];
      for (const topic of SHOPIFY_ORDER_FLOW_TOPICS) {
        const gqlTopic = toShopifyGraphqlWebhookTopic(topic);
        const match = existing.find((w) => {
          try {
            return toShopifyGraphqlWebhookTopic(w.topic) === gqlTopic;
          } catch {
            return false;
          }
        });
        if (match?.callbackUrl && urlsMatch(match.callbackUrl, callbackUrl)) {
          created.push(match.id);
          continue;
        }
        if (match) {
          try {
            await deleteWebhook(store.shopDomain, token, match.id);
          } catch (error) {
            console.error(`[growth] Failed to replace Shopify webhook ${match.id}:`, error);
          }
        }
        try {
          created.push(await createWebhook(store.shopDomain, token, { topic, address: callbackUrl }));
        } catch (error) {
          failures.push(`${topic}: ${error instanceof Error ? error.message : 'failed'}`);
        }
      }

      // Drop leftover Podo callbacks for topics we no longer register.
      const refreshed = await listWebhooks(store.shopDomain, token);
      for (const hook of refreshed) {
        if (!hook.callbackUrl || !urlsMatch(hook.callbackUrl, callbackUrl)) continue;
        let gql = '';
        try {
          gql = toShopifyGraphqlWebhookTopic(hook.topic);
        } catch {
          continue;
        }
        if (wanted.has(gql)) continue;
        try {
          await deleteWebhook(store.shopDomain, token, hook.id);
        } catch (error) {
          console.error(`[growth] Failed to delete obsolete Shopify webhook ${hook.id}:`, error);
        }
      }

      if (created.length === 0) {
        throw new HttpError(502, `Could not register any webhooks. ${failures.join('; ')}`);
      }

      const updated = await prisma.socialShopifyStore.update({
        where: { id: store.id },
        data: {
          webhooksEnabled: true,
          status: 'active',
          lastError: failures.length ? `Some topics failed: ${failures.join('; ')}`.slice(0, 1000) : null,
        },
      });
      return toDto(updated);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof ShopifyApiError) {
        throw new HttpError(error.isAuthError ? 400 : 502, error.message);
      }
      throw error;
    }
  },

  /** Unregisters our callback webhooks and clears the live-events flag. */
  async disableLiveEvents(organizationId: string, customerId: string): Promise<ShopifyStoreDto> {
    const store = await requireStore(organizationId, customerId);
    try {
      const token = await resolveStoreToken(store);
      await removeOurWebhooks(store.shopDomain, token, webhookCallbackUrl());
    } catch (error) {
      // Still mark disabled locally if Shopify rejects (app deleted / secret rotated).
      console.error(`[growth] disableLiveEvents Shopify call failed for ${store.shopDomain}:`, error);
    }
    const updated = await prisma.socialShopifyStore.update({
      where: { id: store.id },
      data: { webhooksEnabled: false },
    });
    return toDto(updated);
  },

  /** Saved store insights (last 30 days, totals only) for the Shopify sales tab. Reads no live data. */
  async insights(
    organizationId: string,
    customerId: string
  ): Promise<{ connected: boolean; currency: string | null; insights: StoreInsights | null; insightsAt: string | null }> {
    const store = await prisma.socialShopifyStore.findFirst({
      where: { organizationId, customerId },
      select: { currency: true, insights: true, insightsAt: true },
    });
    return {
      connected: Boolean(store),
      currency: store?.currency ?? null,
      insights: (store?.insights as StoreInsights | null | undefined) ?? null,
      insightsAt: store?.insightsAt?.toISOString() ?? null,
    };
  },

  /** Recent orders, repeat customers and gifts, read live. Null without a store. `names`: the user may see customers' names. */
  async customers(
    organizationId: string,
    customerId: string,
    names: boolean
  ): Promise<{ currency: string | null; customers: StoreCustomers } | null> {
    const store = await prisma.socialShopifyStore.findFirst({ where: { organizationId, customerId } });
    if (!store) return null;
    try {
      const token = await resolveStoreToken(store);
      return { currency: store.currency, customers: await fetchStoreCustomers(store.shopDomain, token, names) };
    } catch (error) {
      if (error instanceof ShopifyApiError) throw new HttpError(error.status === 429 ? 429 : 502, error.message);
      throw error;
    }
  },

  /**
   * Pulls the last 60 days of orders and (when available) traffic into daily rows + a funnel snapshot,
   * and every few hours (`forceInsights`: now) the store insights.
   */
  async syncStore(storeId: string, options: { forceInsights?: boolean } = {}): Promise<{ days: number; traffic: boolean }> {
    const store = await prisma.socialShopifyStore.findUnique({ where: { id: storeId } });
    if (!store) return { days: 0, traffic: false };

    try {
      const token = await resolveStoreToken(store);
      const today = localDay(new Date(), store.timeZone);
      const since = shiftDay(today, -(ORDER_LOOKBACK_DAYS - 1));
      const orders = await fetchOrdersSince(
        store.shopDomain,
        token,
        // East of London the store's day starts before midnight UTC.
        `${shiftDay(since, -1)}T00:00:00Z`
      );
      const buckets = bucketOrders(orders, store.timeZone);

      const { traffic, trafficError } = await fetchDailyTraffic(store.shopDomain, token);

      for (const day of daysBetween(since, today)) {
        const bucket = buckets.get(day) ?? { orders: 0, sales: 0, cancelledOrders: 0, cancelledSales: 0 };
        const t = traffic?.get(day);
        const row = {
          orders: bucket.orders,
          sales: bucket.sales.toFixed(2),
          cancelledOrders: bucket.cancelledOrders,
          cancelledSales: bucket.cancelledSales.toFixed(2),
          ...(traffic ? { sessions: t?.sessions ?? 0, addToCart: t?.addToCart ?? null, checkouts: t?.checkouts ?? null } : {}),
        };
        await prisma.shopifyDailyMetric.upsert({
          where: { storeId_date: { storeId: store.id, date: dayToDate(day) } },
          update: row,
          create: {
            storeId: store.id,
            organizationId: store.organizationId,
            customerId: store.customerId,
            date: dayToDate(day),
            ...row,
          },
        });
      }

      if (traffic) {
        await saveTrafficSnapshot(store, token, today, buckets);
      }

      await prisma.socialShopifyStore.update({
        where: { id: store.id },
        data: {
          status: 'active',
          lastError: null,
          lastSyncedAt: new Date(),
          trafficAvailable: Boolean(traffic),
          trafficError: traffic ? null : trafficError,
        },
      });
      if (options.forceInsights || insightsDue(store.insightsAt)) await saveInsights(store, token, today);
      return { days: ORDER_LOOKBACK_DAYS, traffic: Boolean(traffic) };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sync failed';
      await prisma.socialShopifyStore.update({
        where: { id: store.id },
        data: { status: 'error', lastError: message.slice(0, 1000) },
      });
      if (error instanceof ShopifyApiError && error.status === 429) throw error; // let BullMQ retry
      console.error(`[growth] Shopify sync failed for ${store.shopDomain}: ${message}`);
      return { days: 0, traffic: false };
    }
  },
};

/** Tries both ShopifyQL time-series spellings; returns null + reason when the store does not expose sessions. */
async function fetchDailyTraffic(
  shopDomain: string,
  token: string
): Promise<{ traffic: Map<string, TrafficDay> | null; trafficError: string | null }> {
  const metrics = 'sessions, sessions_with_cart_additions, sessions_that_completed_checkout';
  const attempts = [
    `FROM sessions SHOW ${metrics} TIMESERIES day SINCE -${ORDER_LOOKBACK_DAYS}d UNTIL today`,
    `FROM sessions SHOW ${metrics} GROUP BY day SINCE -${ORDER_LOOKBACK_DAYS}d UNTIL today ORDER BY day`,
    `FROM sessions SHOW sessions GROUP BY day SINCE -${ORDER_LOOKBACK_DAYS}d UNTIL today ORDER BY day`,
  ];
  let lastError = 'Shopify did not return session data.';
  for (const query of attempts) {
    try {
      const table = await runShopifyql(shopDomain, token, query);
      const parsed = parseTrafficByDay(table);
      if (parsed.size > 0) return { traffic: parsed, trafficError: null };
      lastError = 'Shopify returned no session rows for this store.';
    } catch (error) {
      lastError =
        error instanceof ShopifyApiError && error.isAuthError
          ? 'Sessions need the read_reports permission on the Shopify app.'
          : error instanceof Error
            ? error.message
            : lastError;
    }
  }
  return { traffic: null, trafficError: lastError.slice(0, 1000) };
}

async function tryBreakdown(shopDomain: string, token: string, dimension: string): Promise<ShopifyqlTable | null> {
  const queries = [
    `FROM sessions SHOW sessions, sessions_with_cart_additions GROUP BY ${dimension} SINCE -${TRAFFIC_BREAKDOWN_DAYS}d UNTIL today ORDER BY sessions DESC LIMIT 10`,
    `FROM sessions SHOW sessions GROUP BY ${dimension} SINCE -${TRAFFIC_BREAKDOWN_DAYS}d UNTIL today ORDER BY sessions DESC LIMIT 10`,
  ];
  for (const query of queries) {
    try {
      return await runShopifyql(shopDomain, token, query);
    } catch {
      // try the next spelling
    }
  }
  return null;
}

async function saveTrafficSnapshot(
  store: SocialShopifyStore,
  token: string,
  today: string,
  buckets: Map<string, { orders: number }>
) {
  const periodStart = shiftDay(today, -(TRAFFIC_BREAKDOWN_DAYS - 1));
  const rows = await prisma.shopifyDailyMetric.findMany({
    where: { storeId: store.id, date: { gte: dayToDate(periodStart), lte: dayToDate(today) } },
  });
  const sessions = rows.reduce((sum, r) => sum + (r.sessions ?? 0), 0);
  const addToCart = rows.reduce((sum, r) => sum + (r.addToCart ?? 0), 0);
  let orders = 0;
  for (const day of daysBetween(periodStart, today)) orders += buckets.get(day)?.orders ?? 0;

  const [landing, sources, devices] = await Promise.all([
    tryBreakdown(store.shopDomain, token, 'landing_page_path'),
    tryBreakdown(store.shopDomain, token, 'referrer_source'),
    tryBreakdown(store.shopDomain, token, 'session_device_type'),
  ]);

  await prisma.shopifyTrafficSnapshot.create({
    data: {
      storeId: store.id,
      organizationId: store.organizationId,
      customerId: store.customerId,
      periodStart: dayToDate(periodStart),
      periodEnd: dayToDate(today),
      sessions,
      addToCart,
      orders,
      landing: landing ? parseBreakdown(landing, [/landing/i, /page/i]) : [],
      sources: sources ? parseBreakdown(sources, [/referrer/i, /source/i]) : [],
      devices: devices ? parseBreakdown(devices, [/device/i]) : [],
      note: null,
    },
  });
  // Keep the last 30 snapshots per store.
  const old = await prisma.shopifyTrafficSnapshot.findMany({
    where: { storeId: store.id },
    orderBy: { createdAt: 'desc' },
    skip: 30,
    select: { id: true },
  });
  if (old.length) await prisma.shopifyTrafficSnapshot.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
}

/** Never fails the sync: the orders above are already saved, and the old insights stay on a problem. */
async function saveInsights(store: SocialShopifyStore, token: string, today: string): Promise<void> {
  try {
    const insights = await fetchStoreInsights(store.shopDomain, token, today);
    // Only on the store we read: it may have been connected to another shop meanwhile.
    await prisma.socialShopifyStore.updateMany({
      where: { id: store.id, shopDomain: store.shopDomain },
      data: { insights: insights as unknown as Prisma.InputJsonObject, insightsAt: new Date() },
    });
  } catch (error) {
    console.error(`[growth] Shopify insights failed for ${store.shopDomain}: ${error instanceof Error ? error.message : error}`);
  }
}

async function requireStore(organizationId: string, customerId: string): Promise<SocialShopifyStore> {
  const store = await prisma.socialShopifyStore.findFirst({ where: { organizationId, customerId } });
  if (!store) throw new HttpError(404, 'Connect the Shopify store first.');
  return store;
}

async function removeOurWebhooks(shopDomain: string, token: string, callbackUrl: string): Promise<void> {
  const existing = await listWebhooks(shopDomain, token);
  const ours = existing.filter((sub) => sub.callbackUrl && urlsMatch(sub.callbackUrl, callbackUrl));
  for (const sub of ours) {
    try {
      await deleteWebhook(shopDomain, token, sub.id);
    } catch (error) {
      console.error(`[growth] Failed to delete Shopify webhook ${sub.id}:`, error);
    }
  }
}

function urlsMatch(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return left.origin === right.origin && left.pathname.replace(/\/$/, '') === right.pathname.replace(/\/$/, '');
  } catch {
    return a.replace(/\/$/, '') === b.replace(/\/$/, '');
  }
}

