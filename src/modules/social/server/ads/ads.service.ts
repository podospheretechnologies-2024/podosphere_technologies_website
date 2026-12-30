import 'server-only';
import { encrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import type { AdAccountItem } from '../../types/ads';
import { graphGet, graphGetAll } from '../integrations/providers/meta/graph-client';
import { mayUseServerCredentials } from '../operator-credentials';
import { adsGraphConfig, getPaged } from './ads-graph';
import { adsReads, requireToken, scopedAccount, toAccountItem } from './ads-read';
import { forgetRefusals } from './ads-sync';
import {
  metaAdsOAuthState,
  metaAdsPendingStore,
  type MetaAdsPendingAccount,
} from './meta-ads-oauth-state';

export { AdsGraphError, adsGraphConfig, adsGraphGet, adsGraphPost } from './ads-graph';

/**
 * Facebook Login scope for “Connect ad account”: reading only. Meta refuses the whole login when the
 * app lacks any scope in the list, so ask for nothing the numbers don't need. Pausing an ad needs
 * ads_management, which accounts on the system user token can have.
 */
const ADS_OAUTH_SCOPES = ['ads_read'] as const;

// The connected ad accounts. What their pages show is in ads-read.ts, what brings the numbers here in
// ads-sync.ts, and everything that changes an ad account in ads-write.service.ts.

/**
 * Bootstrap token for agency `me/adaccounts` sync only.
 * The reads of an account use per-account `accessTokenEncrypted` — never this env value.
 */
async function bootstrapSyncToken(organizationId: string): Promise<string> {
  const token = getServerEnv().META_SYSTEM_USER_TOKEN;
  if (!token) {
    throw new HttpError(
      503,
      'Ads sync is not configured. Set META_SYSTEM_USER_TOKEN for initial account discovery, or set a per-account token via the admin API.'
    );
  }
  if (!(await mayUseServerCredentials(organizationId))) {
    throw new HttpError(
      403,
      'Connect your own Meta ad account to this workspace. Press "Connect ad account" and log in with Facebook.'
    );
  }
  return token;
}

export const adsService = {
  /** True when bootstrap env token is set (agency discovery sync). */
  isConfigured(): boolean {
    return Boolean(getServerEnv().META_SYSTEM_USER_TOKEN);
  },

  /** True when Facebook Login for ads is possible (same Meta app as Pages/IG). */
  isOAuthConfigured(): boolean {
    const env = getServerEnv();
    return Boolean(env.META_APP_ID && env.META_APP_SECRET);
  },

  /**
   * Ads UI is usable when system-user sync, user OAuth, or any scoped account token is available.
   */
  async isConfiguredForOrg(organizationId: string): Promise<boolean> {
    if (this.isOAuthConfigured()) return true;
    if (this.isConfigured() && (await mayUseServerCredentials(organizationId))) return true;
    const withToken = await prisma.adAccount.count({
      where: { organizationId, accessTokenEncrypted: { not: null } },
    });
    return withToken > 0;
  },

  /**
   * Ad accounts assigned in DB for this scope (organization + optional client filter).
   * Never uses Meta `me/adaccounts` — that is sync-only.
   */
  async listAccounts(scope: ClientScope): Promise<AdAccountItem[]> {
    const accounts = await prisma.adAccount.findMany({
      where: scopeWhere(scope),
      orderBy: { name: 'asc' },
    });
    if (accounts.length === 0) return [];

    // PS-07: spend over the same 30 days (org timezone) as the Overview, from stored insights.
    const window = lastDays(30, await orgTimeZone(scope.organizationId));
    const spendRows = await prisma.adInsightDaily.groupBy({
      by: ['adAccountId'],
      where: {
        adAccountId: { in: accounts.map((acc) => acc.id) },
        level: 'campaign',
        date: { gte: window.from, lte: window.to },
      },
      _sum: { spend: true },
    });
    const spendByAccount = new Map(
      spendRows.map((row) => [row.adAccountId, Number(row._sum.spend ?? 0)])
    );

    return accounts.map((acc) => ({
      id: acc.externalId,
      name: acc.name,
      currency: acc.currency,
      status: acc.status,
      amountSpent: spendByAccount.get(acc.id) ?? 0,
      hasToken: Boolean(acc.accessTokenEncrypted),
      refreshNeeded: acc.refreshNeeded,
    }));
  },

  /** Ensures the account is in scope; throws 404 otherwise (no cross-client leak). */
  async requireAccount(scope: ClientScope, accountId: string): Promise<AdAccountItem> {
    return toAccountItem(await scopedAccount(scope, accountId));
  },

  /**
   * Decrypt the stored per-account Meta token. Refuses when missing (no global env fallback).
   */
  async requireAccountToken(scope: ClientScope, accountId: string): Promise<string> {
    return requireToken(await scopedAccount(scope, accountId));
  },

  /**
   * Admin/agency: encrypt and store a Meta token for one ad account in this organization.
   */
  async setAccountToken(
    organizationId: string,
    accountId: string,
    accessToken: string
  ): Promise<void> {
    const row = await prisma.adAccount.findFirst({
      where: { organizationId, externalId: accountId },
      select: { id: true },
    });
    if (!row) {
      throw new HttpError(404, 'Ad account not found in this organization');
    }
    await prisma.adAccount.update({
      where: { id: row.id },
      data: {
        accessTokenEncrypted: encrypt(accessToken.trim()),
        refreshNeeded: false,
        tokenSource: 'per_account',
      },
    });
    await forgetRefusals([row.id]);
  },

  /** Clears the stored Meta token for one scoped ad account (Disconnect). */
  async disconnectAccountToken(scope: ClientScope, accountId: string): Promise<void> {
    await this.requireAccount(scope, accountId);
    const result = await prisma.adAccount.updateMany({
      where: { externalId: accountId, ...scopeWhere(scope) },
      data: {
        accessTokenEncrypted: null,
        refreshNeeded: false,
        tokenSource: 'system_user',
      },
    });
    if (result.count === 0) {
      throw new HttpError(404, 'Ad account not found or not shared with this workspace');
    }
  },

  adsOAuthRedirectUri(): string {
    return new URL('/api/social/ads/accounts/callback', getServerEnv().APP_URL).toString();
  },

  /**
   * Starts Facebook Login for ads_read (reuses Meta app credentials /
   * dialog/oauth pattern from the Facebook channel provider).
   */
  async getConnectUrl(
    organizationId: string,
    customerId?: string | null
  ): Promise<{ url: string }> {
    const env = getServerEnv();
    if (!env.META_APP_ID || !env.META_APP_SECRET) {
      throw new HttpError(
        400,
        'Meta Ads connect is not configured. Set META_APP_ID and META_APP_SECRET in .env.'
      );
    }

    const state = await metaAdsOAuthState.save({
      organizationId,
      customerId: customerId || undefined,
    });
    const params = new URLSearchParams({
      client_id: env.META_APP_ID,
      redirect_uri: this.adsOAuthRedirectUri(),
      state,
      scope: ADS_OAUTH_SCOPES.join(','),
      response_type: 'code',
    });

    return {
      url: `https://www.facebook.com/${env.META_GRAPH_VERSION}/dialog/oauth?${params}`,
    };
  },

  /**
   * Exchanges the OAuth code for a long-lived user token, lists me/adaccounts, and stores a
   * pending pick so the UI can show a checklist before saving.
   */
  async completeConnect(
    organizationId: string,
    code: string,
    state: string
  ): Promise<{ accountCount: number }> {
    const env = getServerEnv();
    if (!env.META_APP_ID || !env.META_APP_SECRET) {
      throw new HttpError(400, 'Meta Ads connect is not configured');
    }

    const saved = await metaAdsOAuthState.consume(state);
    if (!saved || saved.organizationId !== organizationId) {
      throw new HttpError(400, 'The connection link expired. Please try again.');
    }

    const client = {
      client_id: env.META_APP_ID,
      client_secret: env.META_APP_SECRET,
    };
    const config = adsGraphConfig();

    const shortLived = await graphGet<{ access_token: string }>(config, 'oauth/access_token', '', {
      ...client,
      redirect_uri: this.adsOAuthRedirectUri(),
      code,
    });
    const longLived = await graphGet<{ access_token: string }>(config, 'oauth/access_token', '', {
      ...client,
      grant_type: 'fb_exchange_token',
      fb_exchange_token: shortLived.access_token,
    });
    const userToken = longLived.access_token;

    const rows = await graphGetAll<{
      id: string;
      account_id?: string;
      name?: string;
      currency?: string;
      account_status?: number;
      timezone_name?: string;
      business?: { id?: string; name?: string };
    }>(config, 'me/adaccounts', userToken, {
      fields: 'id,account_id,name,currency,account_status,timezone_name,business{id,name}',
      limit: 100,
    });

    const accounts: MetaAdsPendingAccount[] = rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      name: row.name ?? row.id,
      currency: row.currency ?? 'INR',
      accountStatus: row.account_status ?? 1,
      timezoneName: row.timezone_name,
    }));

    if (accounts.length === 0) {
      throw new HttpError(
        400,
        'No Meta ad accounts were shared. Reconnect and select at least one ad account.'
      );
    }

    await metaAdsPendingStore.save(organizationId, {
      organizationId,
      customerId: saved.customerId ?? null,
      accessTokenEncrypted: encrypt(userToken),
      accounts,
    });

    return { accountCount: accounts.length };
  },

  /** Pending ad accounts from the latest OAuth connect (token never exposed). */
  async getPendingAccounts(organizationId: string): Promise<{
    accounts: MetaAdsPendingAccount[];
    customerId: string | null;
  } | null> {
    const pending = await metaAdsPendingStore.get(organizationId);
    if (!pending || pending.organizationId !== organizationId) return null;
    return {
      accounts: pending.accounts,
      customerId: pending.customerId ?? null,
    };
  },

  /**
   * Saves only the ticked ad accounts under this organization (and optional client),
   * with tokenSource=user_oauth so syncAccounts will not overwrite the token.
   */
  async confirmConnectedAccounts(
    organizationId: string,
    externalIds: string[],
    customerId?: string | null
  ): Promise<{ saved: string[] }> {
    if (externalIds.length === 0) {
      throw new HttpError(400, 'Select at least one ad account');
    }

    const pending = await metaAdsPendingStore.consume(organizationId);
    if (!pending || pending.organizationId !== organizationId) {
      throw new HttpError(400, 'The connection session expired. Please connect again.');
    }

    const allowed = new Set(pending.accounts.map((account) => account.id));
    const selected = externalIds.filter((id) => allowed.has(id));
    if (selected.length === 0) {
      throw new HttpError(
        400,
        'None of the selected ad accounts were in the Facebook Login result'
      );
    }

    // PS-04: a request that names a client explicitly may set it; otherwise the switcher client is
    // only used for NEW (or Unassigned) accounts — an account already on a client keeps that client.
    const explicitCustomerId = customerId !== undefined;
    const resolvedCustomerId = explicitCustomerId ? customerId : (pending.customerId ?? null);
    const saved: string[] = [];

    for (const externalId of selected) {
      const meta = pending.accounts.find((account) => account.id === externalId)!;
      const existing = await prisma.adAccount.findUnique({ where: { externalId } });
      if (existing && existing.organizationId !== organizationId) {
        throw new HttpError(
          409,
          `Ad account ${meta.name} is already linked to another organization`
        );
      }

      if (existing) {
        await prisma.adAccount.update({
          where: { id: existing.id },
          data: {
            name: meta.name,
            currency: meta.currency,
            status: meta.accountStatus,
            ...(meta.timezoneName ? { timezoneName: meta.timezoneName } : {}),
            customerId:
              explicitCustomerId || existing.customerId === null
                ? resolvedCustomerId
                : existing.customerId,
            accessTokenEncrypted: pending.accessTokenEncrypted,
            refreshNeeded: false,
            tokenSource: 'user_oauth',
          },
        });
        await forgetRefusals([existing.id]);
      } else {
        await prisma.adAccount.create({
          data: {
            organizationId,
            customerId: resolvedCustomerId,
            externalId,
            name: meta.name,
            currency: meta.currency,
            timezoneName: meta.timezoneName ?? 'Asia/Kolkata',
            status: meta.accountStatus,
            accessTokenEncrypted: pending.accessTokenEncrypted,
            refreshNeeded: false,
            tokenSource: 'user_oauth',
          },
        });
      }
      saved.push(externalId);
    }

    return { saved };
  },

  /**
   * Agency sync: pulls Meta `me/adaccounts` into `ad_accounts` for this organization.
   * Only for the operator's own workspace; any other one connects with Facebook Login.
   * Uses META_SYSTEM_USER_TOKEN for discovery only and stores that token on each upserted account.
   * Does not change customerId assignment; UI lists still come from listAccounts(scope).
   */
  async syncAccounts(organizationId: string): Promise<void> {
    const token = await bootstrapSyncToken(organizationId);
    const encrypted = encrypt(token);
    const result = await getPaged<{
      id: string;
      name?: string;
      currency?: string;
      timezone_name?: string;
      account_status?: number;
    }>(token, 'me/adaccounts', { fields: 'name,currency,timezone_name,account_status' });
    for (const acc of result) {
      await prisma.adAccount.upsert({
        where: { externalId: acc.id },
        update: {
          name: acc.name ?? acc.id,
          // Meta always returns `currency` for a real ad account; INR (not USD) is the
          // correct last-resort default for this agency's accounts if it's ever missing.
          currency: acc.currency ?? 'INR',
          timezoneName: acc.timezone_name ?? 'UTC',
          status: acc.account_status ?? 1,
        },
        create: {
          organizationId,
          externalId: acc.id,
          name: acc.name ?? acc.id,
          currency: acc.currency ?? 'INR',
          timezoneName: acc.timezone_name ?? 'UTC',
          status: acc.account_status ?? 1,
          accessTokenEncrypted: encrypted,
          refreshNeeded: false,
          tokenSource: 'system_user',
        },
      });
    }

    // Stamp bootstrap token onto new/empty rows and any still on system_user source.
    // Never overwrite tokenSource=per_account or user_oauth (Facebook Login / admin paste).
    const stamped = {
      organizationId,
      OR: [{ accessTokenEncrypted: null }, { tokenSource: 'system_user' }],
    };
    const again = await prisma.adAccount.findMany({ where: stamped, select: { id: true } });
    await prisma.adAccount.updateMany({
      where: stamped,
      data: {
        accessTokenEncrypted: encrypted,
        refreshNeeded: false,
        tokenSource: 'system_user',
      },
    });
    await forgetRefusals(again.map(({ id }) => id));
  },

  /** The Ads page, from our database. */
  ...adsReads,
};
