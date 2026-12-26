import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getServerEnv } from '@/shared/lib/env';
import { HttpError } from '@/shared/server/http-error';
import { fetchPublicUrl } from '@/shared/server/public-fetch';

/** POST to the store's own *.myshopify.com host only; never follows redirects (token header). */
async function safePublicFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
): Promise<Response> {
  const { response } = await fetchPublicUrl(url, { ...init, timeoutMs: 30_000, maxRedirects: 0 });
  return response;
}

/**
 * Thin Shopify Admin GraphQL client for the Growth Desk.
 *
 * Read scopes used: read_orders (orders, sales), read_reports (ShopifyQL sessions — optional),
 * read_content + write_content (blog publish — optional, only on an explicit Publish).
 * Nothing here touches products, prices, discounts or theme.
 */

export class ShopifyApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly isAuthError = false
  ) {
    super(message);
    this.name = 'ShopifyApiError';
  }
}

/**
 * What a 403 from the Admin API means, in words for the Setup screen. Besides a missing scope,
 * Shopify answers 403 for a non-expiring token of an app made since 1 Dec 2026, and for a request
 * from an address that is not on the app's IP allowlist.
 */
export function describeForbidden(body: string): string {
  if (/non-expiring access tokens/i.test(body)) {
    return 'Shopify no longer accepts this kind of token for the app. Press Connect with Shopify again in Growth → Setup.';
  }
  if (/\bIP\b|allowlist|network polic|blocks all admin api/i.test(body)) {
    return 'Shopify refused the address of our server. In the app\'s Settings → IP allowlist, add the server\'s address, then try again.';
  }
  return 'The token is missing a permission (scope) this needs.';
}

const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** Accepts "my-store", "my-store.myshopify.com" or "https://my-store.myshopify.com/admin". */
export function normalizeShopDomain(input: string): string {
  let value = input.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (value && !value.includes('.')) value = `${value}.myshopify.com`;
  if (!SHOP_DOMAIN_RE.test(value)) {
    throw new HttpError(
      400,
      'Enter the store\'s myshopify.com address, e.g. "siyara-beauty.myshopify.com" (Shopify admin → Settings → Domains).'
    );
  }
  return value;
}

export async function shopifyGraphql<T>(
  shopDomain: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  const version = getServerEnv().SHOPIFY_API_VERSION;
  const response = await safePublicFetch(`https://${shopDomain}/admin/api/${version}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (response.status === 401 || response.status === 403) {
    throw new ShopifyApiError(
      response.status === 401
        ? 'Shopify rejected the access token. Create a new token and connect again.'
        : describeForbidden(await response.text().catch(() => '')),
      response.status,
      true
    );
  }
  if (response.status === 429) {
    throw new ShopifyApiError('Shopify rate limit reached. Try again in a minute.', 429);
  }
  if (!response.ok) {
    throw new ShopifyApiError(`Shopify returned ${response.status}`, response.status);
  }

  const payload = (await response.json()) as {
    data?: T;
    errors?: { message: string; extensions?: { code?: string } }[] | string;
  };
  if (payload.errors) {
    const errors = Array.isArray(payload.errors) ? payload.errors : [{ message: String(payload.errors) }];
    if (errors.some((e) => e.extensions?.code === 'THROTTLED')) {
      throw new ShopifyApiError('Shopify rate limit reached. Try again in a minute.', 429);
    }
    const denied = errors.some((e) => e.extensions?.code === 'ACCESS_DENIED');
    throw new ShopifyApiError(errors.map((e) => e.message).join('; ').slice(0, 500), denied ? 403 : 400, denied);
  }
  if (!payload.data) throw new ShopifyApiError('Shopify returned no data', 502);
  return payload.data;
}

/** Dev Dashboard apps: exchange client id + secret for a short-lived Admin API token. */
export async function exchangeClientCredentials(
  shopDomain: string,
  clientId: string,
  clientSecret: string
): Promise<{ accessToken: string; scope: string | null; expiresAt: Date | null }> {
  const response = await safePublicFetch(`https://${shopDomain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
  });
  if (!response.ok) {
    // Shopify's own reason tells a wrong secret apart from "this app may not use this login on
    // this store" (an app in a Partner organisation on a client's store).
    let reason = '';
    try {
      const text = await response.text();
      try {
        const parsed = JSON.parse(text) as { error?: string; error_description?: string; errors?: string };
        reason = [parsed.error, parsed.error_description ?? parsed.errors].filter(Boolean).join(': ');
      } catch {
        // Shopify answers this endpoint with an HTML page; the reason is in its <title>.
        const title = /<title>([^<]*)<\/title>/i.exec(text)?.[1]?.trim() ?? '';
        reason = text.trimStart().startsWith('<') ? title : text;
      }
    } catch {
      reason = '';
    }
    if (reason.includes('shop_not_permitted')) {
      throw new ShopifyApiError(
        'The keys are correct, but Shopify does not allow the Client ID + secret login on this store, because the app and the store are in different Shopify organisations. Create the app inside the store\'s own Shopify account, or use the install-link login.',
        response.status,
        true
      );
    }
    const detail = reason ? ` Shopify said: ${reason.slice(0, 200)} (HTTP ${response.status}).` : ` (HTTP ${response.status}).`;
    throw new ShopifyApiError(
      `Shopify did not accept the client ID and secret. Check that the app is installed on this store.${detail}`,
      response.status,
      true
    );
  }
  const body = (await response.json()) as { access_token?: string; scope?: string; expires_in?: number };
  if (!body.access_token) throw new ShopifyApiError('Shopify returned no access token', 502, true);
  return {
    accessToken: body.access_token,
    scope: body.scope ?? null,
    expiresAt: body.expires_in ? new Date(Date.now() + (body.expires_in - 300) * 1000) : null,
  };
}

// ---------- install-link login (authorization code grant) ----------
//
// For an app that lives in the agency's Partner organisation and is installed on a client's
// store with a custom install link. Shopify refuses the client-credentials login there
// (shop_not_permitted), so the owner approves once in the browser and we get an offline token.

/** Shopify's approval screen for this store. `redirectUri` must be listed on the app version. */
export function buildShopifyAuthorizeUrl(input: {
  shopDomain: string;
  clientId: string;
  scopes: readonly string[];
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    scope: input.scopes.join(','),
    redirect_uri: input.redirectUri,
    state: input.state,
  });
  return `https://${input.shopDomain}/admin/oauth/authorize?${params}`;
}

/**
 * Checks the `hmac` Shopify adds to the redirect back to us: every other query parameter,
 * sorted by name, joined as `key=value&…`, HMAC-SHA256 with the app client secret, hex.
 */
export function verifyShopifyOAuthHmac(params: URLSearchParams, clientSecret: string): boolean {
  const given = params.get('hmac');
  if (!given || !/^[0-9a-f]{64}$/i.test(given)) return false;
  const message = [...params.entries()]
    .filter(([key]) => key !== 'hmac' && key !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const expected = createHmac('sha256', clientSecret).update(message, 'utf8').digest();
  const actual = Buffer.from(given, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface OfflineToken {
  accessToken: string;
  scope: string | null;
  expiresAt: Date | null;
  /** Null when Shopify answered with an old-style token that does not expire. */
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
}

/** Renew a token this long before Shopify ends it. */
const EXPIRY_MARGIN_SECONDS = 300;

function parseOfflineToken(body: {
  access_token?: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}): OfflineToken {
  if (!body.access_token) throw new ShopifyApiError('Shopify returned no access token', 502, true);
  const endsIn = (seconds: number | undefined, margin = 0) =>
    seconds ? new Date(Date.now() + (seconds - margin) * 1000) : null;
  return {
    accessToken: body.access_token,
    scope: body.scope ?? null,
    expiresAt: endsIn(body.expires_in, EXPIRY_MARGIN_SECONDS),
    refreshToken: body.refresh_token ?? null,
    refreshExpiresAt: body.refresh_token ? endsIn(body.refresh_token_expires_in) : null,
  };
}

/**
 * Swaps the one-time `code` from the redirect for an offline Admin API token.
 *
 * `expiring=1` asks for a one-hour token plus a refresh token. Apps made since 1 Dec 2026 must use
 * these: https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens
 */
export async function exchangeAuthorizationCode(
  shopDomain: string,
  clientId: string,
  clientSecret: string,
  code: string
): Promise<OfflineToken> {
  const response = await safePublicFetch(`https://${shopDomain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, expiring: '1' }).toString(),
  });
  if (!response.ok) {
    throw new ShopifyApiError(
      `Shopify did not accept the approval (HTTP ${response.status}). Check the Client secret, then press Connect with Shopify again.`,
      response.status,
      true
    );
  }
  return parseOfflineToken((await response.json()) as Parameters<typeof parseOfflineToken>[0]);
}

/**
 * Buys the next token pair with the refresh token. Shopify returns a new refresh token every time;
 * the one we sent keeps working until the new pair is used, so a lost answer can be retried.
 */
export async function refreshOfflineToken(
  shopDomain: string,
  clientId: string,
  clientSecret: string,
  refreshToken: string
): Promise<OfflineToken> {
  const response = await safePublicFetch(`https://${shopDomain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }).toString(),
  });
  if (response.status === 402) {
    throw new ShopifyApiError('Shopify has frozen this store (unpaid plan). The sync goes on when the store is open again.', 402);
  }
  if (response.status >= 400 && response.status < 500 && response.status !== 429) {
    throw new ShopifyApiError(
      'Shopify access for this store has ended. Press Connect with Shopify again in Growth → Setup.',
      response.status,
      true
    );
  }
  if (!response.ok) {
    throw new ShopifyApiError(`Shopify could not renew the access just now (HTTP ${response.status}).`, response.status);
  }
  return parseOfflineToken((await response.json()) as Parameters<typeof parseOfflineToken>[0]);
}

// ---------- queries ----------

export interface ShopInfo {
  name: string;
  currencyCode: string;
  ianaTimezone: string;
  myshopifyDomain: string;
  primaryUrl: string | null;
}

export async function fetchShopInfo(shopDomain: string, token: string): Promise<ShopInfo> {
  const data = await shopifyGraphql<{
    shop: {
      name: string;
      currencyCode: string;
      ianaTimezone: string;
      myshopifyDomain: string;
      primaryDomain: { url: string } | null;
    };
  }>(
    shopDomain,
    token,
    `{ shop { name currencyCode ianaTimezone myshopifyDomain primaryDomain { url } } }`
  );
  return {
    name: data.shop.name,
    currencyCode: data.shop.currencyCode,
    ianaTimezone: data.shop.ianaTimezone,
    myshopifyDomain: data.shop.myshopifyDomain,
    primaryUrl: data.shop.primaryDomain?.url ?? null,
  };
}

export async function fetchGrantedScopes(shopDomain: string, token: string): Promise<string[]> {
  try {
    const data = await shopifyGraphql<{
      currentAppInstallation: { accessScopes: { handle: string }[] };
    }>(shopDomain, token, `{ currentAppInstallation { accessScopes { handle } } }`);
    return data.currentAppInstallation.accessScopes.map((s) => s.handle);
  } catch {
    return [];
  }
}

export interface ShopifyOrderLite {
  createdAt: string;
  cancelledAt: string | null;
  test: boolean;
  total: number;
}

const ORDERS_QUERY = `
query Orders($cursor: String, $query: String!) {
  orders(first: 250, after: $cursor, query: $query, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      createdAt
      cancelledAt
      test
      currentTotalPriceSet { shopMoney { amount } }
    }
  }
}`;

/** Orders created on or after `sinceIso` (read_orders covers the last 60 days). Max 40 pages. */
export async function fetchOrdersSince(
  shopDomain: string,
  token: string,
  sinceIso: string
): Promise<ShopifyOrderLite[]> {
  const out: ShopifyOrderLite[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const data: {
      orders: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: {
          createdAt: string;
          cancelledAt: string | null;
          test: boolean;
          currentTotalPriceSet: { shopMoney: { amount: string } } | null;
        }[];
      };
    } = await shopifyGraphql(shopDomain, token, ORDERS_QUERY, {
      cursor,
      query: `created_at:>='${sinceIso}'`,
    });
    for (const node of data.orders.nodes) {
      out.push({
        createdAt: node.createdAt,
        cancelledAt: node.cancelledAt,
        test: node.test,
        total: Number.parseFloat(node.currentTotalPriceSet?.shopMoney.amount ?? '0') || 0,
      });
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    cursor = data.orders.pageInfo.endCursor;
  }
  return out;
}

export interface ShopifyqlTable {
  columns: string[];
  rows: Record<string, unknown>[];
}

/**
 * ShopifyQL (read_reports). Availability and field names depend on the store's plan and the API
 * version, so callers must treat any error as "traffic not available" and keep going.
 */
export async function runShopifyql(shopDomain: string, token: string, query: string): Promise<ShopifyqlTable> {
  const data = await shopifyGraphql<{
    shopifyqlQuery: {
      parseErrors?: unknown;
      tableData?: { columns?: { name: string }[]; rows?: unknown[] } | null;
    } | null;
  }>(
    shopDomain,
    token,
    `query Q($q: String!) { shopifyqlQuery(query: $q) { parseErrors tableData { columns { name } rows } } }`,
    { q: query }
  );
  const result = data.shopifyqlQuery;
  const parseErrors = result?.parseErrors;
  if (parseErrors && (!Array.isArray(parseErrors) || parseErrors.length > 0)) {
    throw new ShopifyApiError(`ShopifyQL: ${JSON.stringify(parseErrors).slice(0, 300)}`, 400);
  }
  const columns = (result?.tableData?.columns ?? []).map((c) => c.name);
  const rawRows = result?.tableData?.rows ?? [];
  const rows = rawRows.map((row) => {
    if (Array.isArray(row)) {
      return Object.fromEntries(columns.map((name, index) => [name, row[index]]));
    }
    if (typeof row === 'string') {
      try {
        const parsed = JSON.parse(row) as unknown;
        if (Array.isArray(parsed)) return Object.fromEntries(columns.map((name, i) => [name, parsed[i]]));
        return (parsed ?? {}) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return (row ?? {}) as Record<string, unknown>;
  });
  return { columns, rows };
}

export async function listBlogs(
  shopDomain: string,
  token: string
): Promise<{ id: string; title: string; handle: string }[]> {
  const data = await shopifyGraphql<{ blogs: { nodes: { id: string; title: string; handle: string }[] } }>(
    shopDomain,
    token,
    `{ blogs(first: 20) { nodes { id title handle } } }`
  );
  return data.blogs.nodes;
}

/**
 * Verifies X-Shopify-Hmac-Sha256 (base64 HMAC-SHA256 of the raw body with the app client secret).
 * Token-only stores have no client secret — signature verify requires reconnecting with client id + secret.
 */
export function verifyShopifyWebhookHmac(rawBody: string, hmacHeader: string | null, clientSecret: string): boolean {
  if (!hmacHeader) return false;
  const expected = createHmac('sha256', clientSecret).update(rawBody, 'utf8').digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(hmacHeader);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** REST topic (`orders/create`) → GraphQL WebhookSubscriptionTopic (`ORDERS_CREATE`). */
const REST_TO_GQL_WEBHOOK_TOPIC: Record<string, string> = {
  'orders/create': 'ORDERS_CREATE',
  'orders/paid': 'ORDERS_PAID',
  'orders/cancelled': 'ORDERS_CANCELLED',
  'orders/fulfilled': 'ORDERS_FULFILLED',
  'fulfillments/create': 'FULFILLMENTS_CREATE',
  'refunds/create': 'REFUNDS_CREATE',
  'checkouts/create': 'CHECKOUTS_CREATE',
  'checkouts/update': 'CHECKOUTS_UPDATE',
};

export function toShopifyGraphqlWebhookTopic(topic: string): string {
  const trimmed = topic.trim();
  if (trimmed.includes('/')) {
    const mapped = REST_TO_GQL_WEBHOOK_TOPIC[trimmed.toLowerCase()];
    if (!mapped) throw new HttpError(400, `Unsupported Shopify webhook topic: ${topic}`);
    return mapped;
  }
  return trimmed.toUpperCase();
}

export interface ShopifyWebhookSubscription {
  id: string;
  topic: string;
  callbackUrl: string | null;
}

const WEBHOOK_LIST_QUERY = `{
  webhookSubscriptions(first: 50) {
    nodes {
      id
      topic
      endpoint {
        __typename
        ... on WebhookHttpEndpoint { callbackUrl }
      }
    }
  }
}`;

export async function listWebhookSubscriptions(
  shopDomain: string,
  token: string
): Promise<ShopifyWebhookSubscription[]> {
  const data = await shopifyGraphql<{
    webhookSubscriptions: {
      nodes: {
        id: string;
        topic: string;
        endpoint: { __typename: string; callbackUrl?: string } | null;
      }[];
    };
  }>(shopDomain, token, WEBHOOK_LIST_QUERY);
  return data.webhookSubscriptions.nodes.map((node) => ({
    id: node.id,
    topic: node.topic,
    callbackUrl: node.endpoint && 'callbackUrl' in node.endpoint ? (node.endpoint.callbackUrl ?? null) : null,
  }));
}

/** Alias: list Admin API webhook subscriptions for a shop. */
export async function listWebhooks(shop: string, token: string): Promise<ShopifyWebhookSubscription[]> {
  return listWebhookSubscriptions(shop, token);
}

const WEBHOOK_CREATE_MUTATION = `
mutation CreateWebhook($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
    webhookSubscription { id topic }
    userErrors { field message }
  }
}`;

export async function createWebhookSubscription(
  shopDomain: string,
  token: string,
  topic: string,
  callbackUrl: string
): Promise<string> {
  const gqlTopic = toShopifyGraphqlWebhookTopic(topic);
  const data = await shopifyGraphql<{
    webhookSubscriptionCreate: {
      webhookSubscription: { id: string; topic: string } | null;
      userErrors: { field?: string[]; message: string }[];
    };
  }>(shopDomain, token, WEBHOOK_CREATE_MUTATION, {
    topic: gqlTopic,
    webhookSubscription: { uri: callbackUrl, format: 'JSON' },
  });
  const result = data.webhookSubscriptionCreate;
  if (result.userErrors.length || !result.webhookSubscription) {
    throw new ShopifyApiError(
      result.userErrors.map((e) => e.message).join('; ') || `Could not register ${gqlTopic}`,
      400
    );
  }
  return result.webhookSubscription.id;
}

/** Alias: register one webhook (`topic` may be REST or GraphQL form). */
export async function createWebhook(
  shop: string,
  token: string,
  opts: { topic: string; address: string }
): Promise<string> {
  return createWebhookSubscription(shop, token, opts.topic, opts.address);
}

const WEBHOOK_DELETE_MUTATION = `
mutation DeleteWebhook($id: ID!) {
  webhookSubscriptionDelete(id: $id) {
    deletedWebhookSubscriptionId
    userErrors { field message }
  }
}`;

export async function deleteWebhookSubscription(shopDomain: string, token: string, id: string): Promise<void> {
  const data = await shopifyGraphql<{
    webhookSubscriptionDelete: {
      deletedWebhookSubscriptionId: string | null;
      userErrors: { field?: string[]; message: string }[];
    };
  }>(shopDomain, token, WEBHOOK_DELETE_MUTATION, { id });
  const errors = data.webhookSubscriptionDelete.userErrors;
  if (errors.length) {
    throw new ShopifyApiError(errors.map((e) => e.message).join('; '), 400);
  }
}

/** Alias: delete a webhook subscription by Admin API id. */
export async function deleteWebhook(shop: string, token: string, id: string): Promise<void> {
  return deleteWebhookSubscription(shop, token, id);
}

export async function createArticle(
  shopDomain: string,
  token: string,
  input: {
    blogId: string;
    title: string;
    bodyHtml: string;
    summary?: string | null;
    handle?: string | null;
    imageUrl?: string | null;
    author: string;
    tags?: string[];
  }
): Promise<{ id: string; handle: string; blogHandle: string }> {
  const data = await shopifyGraphql<{
    articleCreate: {
      article: { id: string; handle: string; blog: { handle: string } } | null;
      userErrors: { field?: string[]; message: string }[];
    };
  }>(
    shopDomain,
    token,
    `mutation Create($article: ArticleCreateInput!) {
      articleCreate(article: $article) {
        article { id handle blog { handle } }
        userErrors { field message }
      }
    }`,
    {
      article: {
        blogId: input.blogId,
        title: input.title,
        body: input.bodyHtml,
        summary: input.summary ?? undefined,
        handle: input.handle ?? undefined,
        isPublished: true,
        author: { name: input.author },
        tags: input.tags?.length ? input.tags : undefined,
        image: input.imageUrl ? { url: input.imageUrl, altText: input.title } : undefined,
      },
    }
  );
  const result = data.articleCreate;
  if (result.userErrors.length || !result.article) {
    throw new ShopifyApiError(
      result.userErrors.map((e) => e.message).join('; ') || 'Shopify did not create the article',
      400
    );
  }
  return { id: result.article.id, handle: result.article.handle, blogHandle: result.article.blog.handle };
}
