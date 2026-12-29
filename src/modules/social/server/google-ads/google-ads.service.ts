import 'server-only';
import { encrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type {
  GoogleAdsAccountItem,
  GoogleAdsOverview,
  GoogleAdsStatusResponse,
} from '../../types/google-ads';
import { adsRange } from '../ads/ads-range';
import type { AdsOverviewDateQuery } from '../ads/ads.schema';
import { readSaved, savedOrLoad } from '../saved-answers/saved-answer';
import {
  adsRequest,
  findConnection,
  findGoogleAdsAccount,
  gaql,
  getValidAccessToken,
  missingEnv,
  requireConfigured,
  tokenRequest,
  type ConnectionRow,
  type GoogleReadOptions,
} from './google-ads-client';
import { googleAdsOAuthState } from './google-ads-oauth-state';
import { savedOverview } from './google-ads-overview';
import {
  forgetGoogleAccounts,
  inTurn,
  numbersRef,
  readNumbers,
  readOlderDays,
  savedOnlyFrom,
  type GoogleNumbers,
} from './google-ads-sync';

// Connecting an account and its page. The calls themselves are in google-ads-client.ts, what is read
// and saved in google-ads-sync.ts, everything that changes an account in google-ads-write.service.ts,
// the extra tables of the Ads page in google-ads-report.service.ts.
// Access level is per Google Cloud project (developer tokens were sunset 9 Sep 2026), so
// GOOGLE_ADS_DEVELOPER_TOKEN is optional and only sent when set. The OAuth client is
// GOOGLE_ADS_CLIENT_* when set, else the shared GOOGLE_CLIENT_*. See docs/GOOGLE_ADS_SETUP.md.

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

const SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/adwords'] as const;

function redirectUri(): string {
  return new URL('/api/social/ads/google/callback', getServerEnv().APP_URL).toString();
}

function toAccountItem(row: {
  googleCustomerId: string;
  name: string;
  currency: string;
  timeZone: string;
  status: string;
  customerId: string | null;
}): GoogleAdsAccountItem {
  return {
    id: row.googleCustomerId,
    name: row.name,
    currency: row.currency,
    timeZone: row.timeZone,
    status: row.status,
    clientId: row.customerId,
  };
}

interface DiscoveredAccount {
  googleCustomerId: string;
  name: string;
  currency: string;
  timeZone: string;
  status: string;
  loginCustomerId: string | null;
}

interface Discovery {
  accounts: DiscoveredAccount[];
  /** Customers Google refused to read this time: what is saved for them stays. */
  unread: string[];
}

/**
 * Lists accessible customers, expanding manager accounts into their client accounts. Throws
 * Google's own reason when it refused every one of them.
 */
async function discoverAccounts(accessToken: string): Promise<Discovery> {
  const { defaultLoginCustomerId } = requireConfigured();
  const listed = await adsRequest<{ resourceNames?: string[] }>(
    'customers:listAccessibleCustomers',
    accessToken,
    undefined
  );
  const ids = (listed.resourceNames ?? []).map((name) => name.replace('customers/', ''));
  const found = new Map<string, DiscoveredAccount>();
  const managers: string[] = [];
  const unread: string[] = [];
  let firstError: unknown = null;

  for (const id of ids) {
    try {
      const [row] = await gaql(
        id,
        accessToken,
        defaultLoginCustomerId,
        'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager, customer.status FROM customer LIMIT 1'
      );
      const customer = row?.customer;
      if (!customer) continue;
      if (customer.manager) {
        managers.push(id);
        continue;
      }
      found.set(id, {
        googleCustomerId: id,
        name: customer.descriptiveName || id,
        currency: customer.currencyCode ?? 'USD',
        timeZone: customer.timeZone ?? 'UTC',
        status: customer.status ?? 'UNKNOWN',
        loginCustomerId: defaultLoginCustomerId ?? null,
      });
    } catch (error) {
      // Not every accessible customer is queryable (cancelled, no permission); skip it.
      unread.push(id);
      firstError ??= error;
    }
  }

  for (const managerId of managers) {
    try {
      const rows = await gaql(
        managerId,
        accessToken,
        managerId,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, customer_client.status, customer_client.manager FROM customer_client WHERE customer_client.manager = false AND customer_client.status != 'CANCELED'"
      );
      for (const row of rows) {
        const client = row.customerClient;
        if (!client?.id) continue;
        found.set(client.id, {
          googleCustomerId: client.id,
          name: client.descriptiveName || client.id,
          currency: client.currencyCode ?? 'USD',
          timeZone: client.timeZone ?? 'UTC',
          status: client.status ?? 'UNKNOWN',
          loginCustomerId: managerId,
        });
      }
    } catch (error) {
      // Manager not readable with this login; its clients are skipped.
      unread.push(managerId);
      firstError ??= error;
    }
  }

  if (found.size === 0 && firstError) throw firstError;
  return { accounts: [...found.values()], unread };
}

async function syncAccounts(connection: ConnectionRow, accessToken: string) {
  try {
    const { accounts, unread } = await discoverAccounts(accessToken);
    for (const account of accounts) {
      await prisma.socialGoogleAdsAccount.upsert({
        where: {
          connectionId_googleCustomerId: {
            connectionId: connection.id,
            googleCustomerId: account.googleCustomerId,
          },
        },
        update: {
          name: account.name,
          currency: account.currency,
          timeZone: account.timeZone,
          status: account.status,
          loginCustomerId: account.loginCustomerId,
        },
        create: {
          organizationId: connection.organizationId,
          connectionId: connection.id,
          ...account,
        },
      });
    }
    const gone = {
      connectionId: connection.id,
      googleCustomerId: {
        notIn: [...accounts.map((account) => account.googleCustomerId), ...unread],
      },
      // `not in` alone would also skip rows without a manager, so those are named.
      OR: [{ loginCustomerId: null }, { loginCustomerId: { notIn: unread } }],
    };
    await forgetGoogleAccounts(gone);
    await prisma.socialGoogleAdsAccount.deleteMany({ where: gone });
    await prisma.socialGoogleAdsConnection.update({
      where: { id: connection.id },
      data: { lastSyncedAt: new Date(), lastError: null },
    });
  } catch (error) {
    const message =
      error instanceof HttpError ? error.message : 'Could not list Google Ads accounts';
    await prisma.socialGoogleAdsConnection.update({
      where: { id: connection.id },
      data: { lastError: message.slice(0, 500) },
    });
  }
}

export const googleAdsService = {
  isConfigured: () => missingEnv().length === 0,

  async getConnectUrl(organizationId: string): Promise<{ url: string }> {
    const { clientId } = requireConfigured();
    const state = await googleAdsOAuthState.save(organizationId);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri(),
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
    });
    return { url: `${AUTH_URL}?${params}` };
  },

  async completeConnect(organizationId: string, code: string, state: string) {
    const savedOrg = await googleAdsOAuthState.consume(state);
    if (!savedOrg || savedOrg !== organizationId) {
      throw new HttpError(400, 'Invalid or expired Google authorization state');
    }
    const { clientId, clientSecret } = requireConfigured();
    const token = await tokenRequest(
      new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri(),
        grant_type: 'authorization_code',
      }),
      'Could not exchange Google authorization code'
    );
    if (!token.scope?.includes('auth/adwords')) {
      throw new HttpError(
        400,
        'Google Ads access was not granted. Allow the Google Ads permission and try again.'
      );
    }

    const profileResponse = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const user = (await profileResponse.json().catch(() => ({}))) as {
      email?: string;
      name?: string;
      picture?: string;
    };
    if (!user.email) throw new HttpError(400, 'Google did not return an email for this account');

    const existing = await findConnection(organizationId);
    const data = {
      email: user.email,
      name: user.name ?? null,
      picture: user.picture ?? null,
      accessToken: encrypt(token.access_token),
      refreshToken: token.refresh_token
        ? encrypt(token.refresh_token)
        : (existing?.refreshToken ?? null),
      tokenExpiration: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
      scopes: token.scope ?? SCOPES.join(' '),
    };
    const connection = await prisma.socialGoogleAdsConnection.upsert({
      where: { organizationId },
      create: { organizationId, ...data },
      update: data,
    });
    await syncAccounts(connection, token.access_token);
  },

  async getStatus(scope: ClientScope): Promise<GoogleAdsStatusResponse> {
    const missing = missingEnv();
    const connection = await findConnection(scope.organizationId);
    if (!connection) {
      return {
        connection: { connected: false, configured: missing.length === 0, missing },
        accounts: [],
      };
    }
    const accounts = await prisma.socialGoogleAdsAccount.findMany({
      where: scopeWhere(scope),
      orderBy: { name: 'asc' },
    });
    return {
      connection: {
        connected: true,
        configured: missing.length === 0,
        missing,
        email: connection.email,
        name: connection.name,
        picture: connection.picture,
        lastSyncedAt: connection.lastSyncedAt?.toISOString() ?? null,
        lastError: connection.lastError,
      },
      accounts: accounts.map(toAccountItem),
    };
  },

  async refresh(organizationId: string) {
    const connection = await findConnection(organizationId);
    if (!connection) throw new HttpError(404, 'Google Ads is not connected');
    await syncAccounts(connection, await getValidAccessToken(connection));
  },

  async disconnect(organizationId: string) {
    await forgetGoogleAccounts({ organizationId });
    await prisma.socialGoogleAdsConnection.deleteMany({ where: { organizationId } });
  },

  async assignAccount(organizationId: string, googleCustomerId: string, clientId: string | null) {
    if (clientId) {
      const client = await prisma.socialCustomer.findFirst({
        where: { id: clientId, organizationId },
        select: { id: true },
      });
      if (!client) throw new HttpError(404, 'Client not found');
    }
    const result = await prisma.socialGoogleAdsAccount.updateMany({
      where: { organizationId, googleCustomerId },
      data: { customerId: clientId },
    });
    if (result.count === 0) throw new HttpError(404, 'Google Ads account not found');
  },

  /**
   * From the database. Google is asked when the account was never read, for `fresh`, when somebody
   * opens days before the saved ones, and after the response when the numbers are a day old.
   */
  async overview(
    scope: ClientScope,
    googleCustomerId: string,
    date: AdsOverviewDateQuery,
    { fresh, later }: GoogleReadOptions = {}
  ): Promise<GoogleAdsOverview> {
    const row = await findGoogleAdsAccount(scope, googleCustomerId);
    const { since, until } = await adsRange(row.organizationId, date);
    const numbers = () =>
      savedOrLoad<GoogleNumbers>(numbersRef(row), () => readNumbers(row, { list: true }), {
        source: 'Google',
        fresh,
        later,
      });
    const wasRead = (await readSaved<GoogleNumbers>(numbersRef(row))).payload !== null;
    const { answer, info } = wasRead ? await numbers() : await inTurn(row.id, numbers);
    const { from, problem } = await readOlderDays(row, since, answer.payload.from);
    const missing = from > since;
    const extra = missing ? [savedOnlyFrom(from), problem] : [];
    return {
      account: toAccountItem(row),
      since,
      until,
      savedFrom: missing ? from : null,
      ...(await savedOverview(row, { since, until }, answer.payload)),
      ...info,
      notice: [info.notice, ...extra].filter(Boolean).join(' ') || null,
    };
  },
};
