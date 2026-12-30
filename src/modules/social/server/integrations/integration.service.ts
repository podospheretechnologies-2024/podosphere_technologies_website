import 'server-only';
import type { Prisma, SocialIntegration } from '@/generated/prisma/client';
import { decrypt, encrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { HttpError } from '@/shared/server/http-error';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import type { PortalSession } from '../approvals/approval.service';
import type {
  AvailableProvider,
  ChannelItem,
  ChannelsResponse,
  ConnectUrlResponse,
  PendingPagesResponse,
} from '../../types/integration';
import { INSIGHTS_KIND } from '../../config/daily-metrics';
import { hasAccountPicker } from '../../config/channel-traits';
import { CHANNEL_MAPPING_SELECT, moveChannelRows } from '../customers/channel-mapping';
import { integrationRegistry } from './core/integration.registry';
import { ProviderError, RefreshTokenError, TransientProviderError } from './core/provider.errors';
import type { AuthTokenDetails, SocialProvider } from './core/social-provider.interface';
import { integrationRepository } from './integration.repository';
import type { CallbackQuery } from './integration.schema';
import { metaPagesPendingStore, type MetaPagesPendingAccount } from './meta-pages-pending';
import { oauthStateStore, startedByClient, type OAuthState } from './oauth-state';
import { PortalConnectError } from './portal-connect-error';
import { getIntegrationQueue, INTEGRATION_JOB } from './integration.queue';
import {
  trySubscribePageAfterConnect,
  tryUnsubscribePageBeforeDisconnect,
} from './providers/meta/meta-webhook-subscribe';
import { planService } from '../billing/plan.service';
import { clientTemplateService } from '../client-templates/client-template.service';
import { getAnalyticsQueue, ANALYTICS_JOB } from '../analytics/analytics.queue';
import { renewMetaAccess } from '../analytics/meta-access';

// Refresh tokens this long before they expire so a scheduled post never uses a stale one.
const REFRESH_BUFFER_MS = 10 * 60 * 1000;
// The refresh job renews every token that expires within this window.
const TOKEN_REFRESH_WINDOW_MS = 24 * 60 * 60 * 1000;
// Removing a channel does not wait longer than this for the platform.
const DISCONNECT_TIMEOUT_MS = 10 * 1000;

type ChannelRow = Awaited<ReturnType<typeof integrationRepository.list>>[number];

function getRedirectUri(identifier: string): string {
  return new URL(
    `/api/social/integrations/callback/${identifier}`,
    getServerEnv().APP_URL
  ).toString();
}

function getProviderOrThrow(identifier: string): SocialProvider {
  const provider = integrationRegistry.get(identifier);
  if (!provider) {
    throw new HttpError(404, `Unknown channel provider "${identifier}"`);
  }
  return provider;
}

function toTokenFields(details: AuthTokenDetails) {
  return {
    accessToken: encrypt(details.accessToken),
    refreshToken: details.refreshToken ? encrypt(details.refreshToken) : null,
    tokenExpiration: details.expiresIn ? new Date(Date.now() + details.expiresIn * 1000) : null,
  };
}

function toChannelItem(row: ChannelRow): ChannelItem {
  return {
    id: row.id,
    providerIdentifier: row.providerIdentifier,
    providerName: integrationRegistry.get(row.providerIdentifier)?.name ?? row.providerIdentifier,
    name: row.name,
    username: row.username,
    picture: row.picture,
    disabled: row.disabled,
    refreshNeeded: row.refreshNeeded,
    inBetweenSteps: row.inBetweenSteps,
    customer: row.customer && { id: row.customer.id, name: row.customer.name },
    clientApproval: Boolean(row.customer?.clientApprovalSince),
    createdAt: row.createdAt.toISOString(),
  };
}

function toAvailableProvider(provider: SocialProvider): AvailableProvider {
  return {
    identifier: provider.identifier,
    name: provider.name,
    configured: provider.isConfigured(),
    requiredEnv: [...provider.requiredEnv],
    maxLength: provider.maxLength(),
  };
}

const EXTRA_CHANNEL_PROVIDERS: AvailableProvider[] = [
  {
    identifier: 'whatsapp',
    name: 'WhatsApp',
    configured: true,
    requiredEnv: [],
    maxLength: 4096,
  },
];

function isMetaPagesProvider(identifier: string): boolean {
  return identifier === 'facebook' || identifier === 'instagram';
}

function settingsObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Settings after a (re)connect: what the login brings goes over what was stored, except for values
 * that are still among its `validSettings`. The scopes are always those of this login.
 */
function mergeSettings(
  stored: unknown,
  {
    metadata,
    validSettings = {},
    grantedScopes,
  }: Pick<AuthTokenDetails, 'metadata' | 'validSettings' | 'grantedScopes'>
): Prisma.InputJsonValue {
  const before = settingsObject(stored);
  const merged: Record<string, unknown> = { ...before, ...metadata };
  for (const [key, valid] of Object.entries(validSettings)) {
    if (valid.includes(before[key])) merged[key] = before[key];
  }
  delete merged.grantedScopes;
  if (grantedScopes) merged.grantedScopes = [...grantedScopes];
  return (Object.keys(merged).length > 0 ? merged : []) as Prisma.InputJsonValue;
}

type ConnectedAccountInput = {
  internalId: string;
  name: string;
  username: string | null;
  picture: string | null;
  metadata?: Record<string, unknown>;
  validSettings?: AuthTokenDetails['validSettings'];
  grantedScopes?: readonly string[];
  /** Plain Page token, only used to subscribe webhooks; never stored unencrypted. */
  accessTokenPlain: string;
  tokens: { accessToken: string; refreshToken: string | null; tokenExpiration: Date | null };
};

/**
 * Saves connected accounts. Client rule (R1/R5/R6): a channel that is already on a client keeps it —
 * moving it is done on the client page with a confirm. A new or Unassigned channel takes `customerId`
 * (the client picked in the switcher), or stays Unassigned when there is none.
 */
async function persistConnectedAccounts(
  organizationId: string,
  identifier: string,
  provider: SocialProvider,
  accounts: ConnectedAccountInput[],
  customerId: string | null
): Promise<SocialIntegration[]> {
  const existing = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: identifier,
      internalId: { in: accounts.map((account) => account.internalId) },
    },
    select: { ...CHANNEL_MAPPING_SELECT, deletedAt: true },
  });
  const existingByInternalId = new Map(existing.map((row) => [row.internalId, row]));

  const integrations: SocialIntegration[] = [];
  for (const details of accounts) {
    const before = existingByInternalId.get(details.internalId);
    const keepClient = before && !before.deletedAt && before.customerId ? before.customerId : null;
    const targetCustomerId = keepClient ?? customerId;
    const saved = await integrationRepository.upsert({
      organizationId,
      providerIdentifier: identifier,
      internalId: details.internalId,
      name: details.name,
      username: details.username,
      picture: details.picture,
      inBetweenSteps: provider.isBetweenSteps,
      customerId: targetCustomerId,
      // A removed channel that comes back starts over, like its client does.
      additionalSettings: mergeSettings(
        before?.deletedAt ? null : before?.additionalSettings,
        details
      ),
      ...details.tokens,
    });
    integrations.push(saved);

    // An Unassigned channel that now gets a client: its earlier rows follow it (R6).
    if (before && before.customerId === null && targetCustomerId) {
      await prisma.$transaction((tx) =>
        moveChannelRows(tx, organizationId, saved, null, targetCustomerId)
      );
    }

    // Page + Instagram webhooks: subscribe the Facebook Page so Meta delivers
    // feed/messages/leadgen to POST /api/webhooks/meta. Best-effort; never blocks connect.
    if (isMetaPagesProvider(identifier)) {
      const meta = details.metadata as { facebookPageId?: string } | undefined;
      const pageId = identifier === 'facebook' ? details.internalId : meta?.facebookPageId;
      void trySubscribePageAfterConnect(pageId, details.accessTokenPlain, {
        organizationId,
        id: saved.id,
      });

      // The saved reason for missing numbers is about the old connection.
      await prisma.socialSyncState
        .updateMany({
          where: { integrationId: saved.id, kind: INSIGHTS_KIND },
          data: { lastError: null, failures: 0 },
        })
        .catch((error) => console.error('[social] could not reset the insights state', error));
      // For the Audience page; not waited for, because a login can bring many Pages.
      void renewMetaAccess(saved);

      // ~90-day media/insights backfill (analytics worker skips if already done).
      void getAnalyticsQueue()
        .add(
          ANALYTICS_JOB.backfill,
          { integrationId: saved.id },
          {
            jobId: `meta.backfill-${saved.id}`,
            removeOnComplete: true,
            removeOnFail: true,
          }
        )
        .catch((error) => {
          console.error('[social] enqueue analytics backfill failed', error);
        });
    }
  }

  await logAudit({
    action: 'integration.connect',
    targetType: 'integration',
    targetId: integrations[0]?.id,
    metadata: { identifier, count: accounts.length, customerId },
  });

  // Template bootstrap: posting schedule hints + set channel remapping.
  const forClient = customerId ? integrations.filter((row) => row.customerId === customerId) : [];
  if (customerId && forClient.length > 0) {
    try {
      await clientTemplateService.applyChannelBootstrap(
        organizationId,
        customerId,
        forClient.map((i) => ({
          id: i.id,
          providerIdentifier: i.providerIdentifier,
        }))
      );
    } catch (error) {
      console.error('[social] template channel bootstrap failed', error);
    }
  }

  return integrations;
}

/**
 * A connection made by a client never touches a channel the agency already has under another client
 * or as Unassigned, and never switches a channel back on that the agency paused.
 */
async function keepOwnAccounts<T extends { internalId: string }>(
  organizationId: string,
  identifier: string,
  accounts: T[],
  customerId: string | undefined
): Promise<{ accounts: T[]; added: T[] }> {
  const taken = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: identifier,
      internalId: { in: accounts.map((details) => details.internalId) },
      deletedAt: null,
    },
    select: { internalId: true, customerId: true, disabled: true },
  });
  const notOwn = new Set(
    taken
      .filter((row) => row.customerId !== customerId || row.disabled)
      .map((row) => row.internalId)
  );
  const own = accounts.filter((details) => !notOwn.has(details.internalId));
  if (accounts.length > 0 && own.length === 0) {
    throw new PortalConnectError(409, 'managed');
  }
  const known = new Set(taken.map((row) => row.internalId));
  return { accounts: own, added: own.filter((details) => !known.has(details.internalId)) };
}

function toPendingAccount(details: AuthTokenDetails): MetaPagesPendingAccount {
  const tokens = toTokenFields(details);
  return {
    internalId: details.internalId,
    name: details.name,
    username: details.username ?? null,
    picture: details.picture ?? null,
    accessTokenEncrypted: tokens.accessToken,
    refreshTokenEncrypted: tokens.refreshToken,
    tokenExpiration: tokens.tokenExpiration?.toISOString() ?? null,
    metadata: details.metadata,
    grantedScopes: details.grantedScopes && [...details.grantedScopes],
  };
}

function fromPendingAccount(account: MetaPagesPendingAccount): ConnectedAccountInput {
  return {
    internalId: account.internalId,
    name: account.name,
    username: account.username,
    picture: account.picture,
    metadata: account.metadata,
    grantedScopes: account.grantedScopes,
    accessTokenPlain: decrypt(account.accessTokenEncrypted),
    tokens: {
      accessToken: account.accessTokenEncrypted,
      refreshToken: account.refreshTokenEncrypted,
      tokenExpiration: account.tokenExpiration ? new Date(account.tokenExpiration) : null,
    },
  };
}

/** The signed-in person who comes back from the provider. */
export type ConnectStarter = {
  organizationId: string;
  startedBy: string;
  /** Set for a client: their own record. */
  customerId?: string;
};

export const integrationService = {
  async list(scope: ClientScope): Promise<ChannelsResponse> {
    const rows = await integrationRepository.list(scope);
    return {
      channels: rows.map(toChannelItem),
      providers: [...integrationRegistry.list().map(toAvailableProvider), ...EXTRA_CHANNEL_PROVIDERS],
    };
  },

  async getConnectUrl(
    organizationId: string,
    identifier: string,
    refreshIntegrationId: string | undefined,
    customerId: string | undefined,
    options: { startedBy: string; fromPortal?: boolean }
  ): Promise<ConnectUrlResponse> {
    const provider = getProviderOrThrow(identifier);
    // Clients add Facebook and Instagram only; any own channel can be reconnected.
    if (options.fromPortal && !refreshIntegrationId && !isMetaPagesProvider(identifier)) {
      throw new PortalConnectError(403, 'not_allowed');
    }
    // Reconnecting a channel does not use a new slot.
    if (!refreshIntegrationId) {
      await planService.assertChannelCapacity(organizationId).catch((error: unknown) => {
        if (options.fromPortal && error instanceof HttpError) {
          throw new PortalConnectError(403, 'no_room');
        }
        throw error;
      });
    }
    if (!provider.isConfigured()) {
      if (options.fromPortal) throw new PortalConnectError(400, 'unavailable');
      throw new HttpError(
        400,
        `${provider.name} is not configured. Set ${provider.requiredEnv.join(' and ')} in .env.`
      );
    }

    if (refreshIntegrationId) {
      const existing = await integrationRepository.findById(organizationId, refreshIntegrationId);
      if (
        !existing ||
        existing.providerIdentifier !== identifier ||
        (options.fromPortal && existing.customerId !== customerId)
      ) {
        throw new HttpError(404, 'Channel not found');
      }
    }

    const { url, state, codeVerifier } = await provider.generateAuthUrl(getRedirectUri(identifier));
    await oauthStateStore.save(state, {
      organizationId,
      providerIdentifier: identifier,
      codeVerifier,
      refreshIntegrationId,
      customerId,
      fromPortal: options.fromPortal || undefined,
      startedBy: options.startedBy,
    });

    return { url };
  },

  /** What was saved when this connection started. Works once: a callback cannot be repeated. */
  async takeConnectState(identifier: string, query: CallbackQuery): Promise<OAuthState | null> {
    const state = query.state ? await oauthStateStore.consume(query.state) : null;
    return state?.providerIdentifier === identifier ? state : null;
  },

  /** `starter` is who is signed in now: only the person who started a connection can finish it. */
  async completeConnect(
    state: OAuthState | null,
    query: CallbackQuery,
    starter: ConnectStarter
  ): Promise<{
    integrations: SocialIntegration[];
    customerId?: string;
    fromPortal?: boolean;
    pendingPages?: boolean;
  }> {
    if ('error' in query) {
      if (state?.fromPortal) throw new PortalConnectError(400, 'cancelled');
      throw new HttpError(400, query.error_description || 'The connection was cancelled');
    }

    if (
      !state ||
      state.organizationId !== starter.organizationId ||
      state.startedBy !== starter.startedBy ||
      (state.fromPortal && state.customerId !== starter.customerId)
    ) {
      throw new PortalConnectError(400, 'expired');
    }
    const { organizationId, providerIdentifier: identifier } = state;
    const provider = getProviderOrThrow(identifier);

    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw new HttpError(404, 'Organization not found');

    const channelCount = await prisma.socialIntegration.count({
      where: { organizationId, deletedAt: null }
    });
    if (!state.refreshIntegrationId && channelCount >= org.maxChannels) {
      if (state.fromPortal) throw new PortalConnectError(403, 'no_room');
      throw new HttpError(403, `Plan limit reached: You can only connect up to ${org.maxChannels} channels. Upgrade your plan to connect more.`);
    }

    const authenticated = await provider.authenticate({
      code: query.code,
      codeVerifier: state.codeVerifier,
      redirectUri: getRedirectUri(identifier),
    });
    let accounts = Array.isArray(authenticated) ? authenticated : [authenticated];

    // Reconnecting renews only the channel it was started from.
    if (state.refreshIntegrationId) {
      const existing = await integrationRepository.findById(
        organizationId,
        state.refreshIntegrationId
      );
      if (!existing) {
        throw new HttpError(404, 'Channel not found');
      }
      accounts = accounts.filter((details) => details.internalId === existing.internalId);
      if (accounts.length === 0) {
        if (state.fromPortal) throw new PortalConnectError(400, 'different_account');
        throw new HttpError(
          400,
          'You signed in with a different account. Reconnect using the original account.'
        );
      }
    }

    if (state.fromPortal) {
      const own = await keepOwnAccounts(organizationId, identifier, accounts, state.customerId);
      accounts = own.accounts;
      // Several new Pages: the client ticks the right ones first (see savePortalPages).
      if (own.added.length > 1) {
        await metaPagesPendingStore.save(state.startedBy, {
          organizationId,
          providerIdentifier: identifier,
          customerId: state.customerId,
          accounts: own.added.map(toPendingAccount),
        });
        return { integrations: [], customerId: state.customerId, fromPortal: true, pendingPages: true };
      }
    }

    // PS-01: Meta and LinkedIn return every Page the person manages. With more than one, hold them for
    // 15 minutes and let the admin tick the ones that belong here instead of importing all of them.
    if (
      hasAccountPicker(identifier) &&
      !state.refreshIntegrationId &&
      !state.fromPortal &&
      accounts.length > 1
    ) {
      await metaPagesPendingStore.save(organizationId, {
        organizationId,
        providerIdentifier: identifier,
        customerId: state.customerId ?? null,
        accounts: accounts.map(toPendingAccount),
      });
      return { integrations: [], customerId: state.customerId, fromPortal: false, pendingPages: true };
    }

    const integrations = await persistConnectedAccounts(
      organizationId,
      identifier,
      provider,
      accounts.map((details) => ({
        internalId: details.internalId,
        name: details.name,
        username: details.username ?? null,
        picture: details.picture ?? null,
        metadata: details.metadata,
        validSettings: details.validSettings,
        grantedScopes: details.grantedScopes,
        accessTokenPlain: details.accessToken,
        tokens: toTokenFields(details),
      })),
      state.customerId ?? null
    );

    return { integrations, customerId: state.customerId, fromPortal: state.fromPortal === true };
  },

  /** Page picker (PS-01): the Pages held after the login at `identifier`, without tokens. */
  async listPendingPages(
    organizationId: string,
    identifier?: string
  ): Promise<PendingPagesResponse | null> {
    const pending = await metaPagesPendingStore.get(organizationId, identifier);
    if (!pending) return null;
    const existing = await prisma.socialIntegration.findMany({
      where: {
        organizationId,
        providerIdentifier: pending.providerIdentifier,
        internalId: { in: pending.accounts.map((account) => account.internalId) },
        deletedAt: null,
      },
      select: { internalId: true, customer: { select: { id: true, name: true } } },
    });
    const byInternalId = new Map(existing.map((row) => [row.internalId, row]));
    const client = pending.customerId
      ? await prisma.socialCustomer.findFirst({
          where: { id: pending.customerId, organizationId, deletedAt: null },
          select: { id: true, name: true },
        })
      : null;
    return {
      providerIdentifier: pending.providerIdentifier,
      client,
      pages: pending.accounts.map((account) => {
        const row = byInternalId.get(account.internalId);
        return {
          internalId: account.internalId,
          name: account.name,
          username: account.username,
          picture: account.picture,
          connected: Boolean(row),
          client: row?.customer ?? null,
        };
      }),
    };
  },

  /** Page picker (PS-01): save only the ticked Pages. Pages not ticked are never stored. */
  async savePendingPages(
    organizationId: string,
    body: { provider?: string; internalIds: string[]; customerId?: string | null }
  ): Promise<{ integrations: SocialIntegration[] }> {
    const pending = await metaPagesPendingStore.consume(organizationId, body.provider);
    if (!pending || pending.organizationId !== organizationId) {
      throw new HttpError(400, 'The Page list expired. Connect again to pick Pages.');
    }
    const provider = getProviderOrThrow(pending.providerIdentifier);
    const wanted = new Set(body.internalIds);
    const picked = pending.accounts.filter((account) => wanted.has(account.internalId));
    if (picked.length === 0) {
      return { integrations: [] };
    }

    const customerId = body.customerId === undefined ? (pending.customerId ?? null) : body.customerId;
    if (customerId) {
      const client = await prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!client) throw new HttpError(404, 'Client not found');
    }

    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw new HttpError(404, 'Organization not found');
    const already = await prisma.socialIntegration.findMany({
      where: {
        organizationId,
        providerIdentifier: pending.providerIdentifier,
        internalId: { in: picked.map((account) => account.internalId) },
        deletedAt: null,
      },
      select: { internalId: true },
    });
    const channelCount = await prisma.socialIntegration.count({
      where: { organizationId, deletedAt: null },
    });
    const adding = picked.length - already.length;
    if (channelCount + adding > org.maxChannels) {
      throw new HttpError(
        403,
        `Plan limit reached: ${adding} new channels would exceed ${org.maxChannels}. Pick fewer Pages or upgrade your plan.`
      );
    }

    const integrations = await persistConnectedAccounts(
      organizationId,
      pending.providerIdentifier,
      provider,
      picked.map(fromPendingAccount),
      customerId
    );
    return { integrations };
  },

  /** Client portal: the Pages held for this login after the platform sent several, without tokens. */
  async listPortalPages(
    session: PortalSession,
    identifier?: string
  ): Promise<{ internalId: string; name: string; username: string | null }[]> {
    const pending = await metaPagesPendingStore.get(startedByClient(session), identifier);
    return (pending?.accounts ?? []).map(({ internalId, name, username }) => ({
      internalId,
      name,
      username,
    }));
  },

  /** Client portal: saves the ticked Pages under the client's own record. The rest is dropped. */
  async savePortalPages(
    session: PortalSession,
    internalIds: string[],
    provider?: string
  ): Promise<void> {
    const { organizationId, customerId } = session;
    const owner = startedByClient(session);
    const pending = await metaPagesPendingStore.get(owner, provider);
    if (
      !pending ||
      pending.organizationId !== organizationId ||
      pending.customerId !== customerId
    ) {
      throw new PortalConnectError(400, 'expired');
    }
    const identifier = pending.providerIdentifier;
    const own = await keepOwnAccounts(
      organizationId,
      identifier,
      pending.accounts.filter((account) => internalIds.includes(account.internalId)),
      customerId
    );
    const [org, channelCount] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: { maxChannels: true },
      }),
      prisma.socialIntegration.count({ where: { organizationId, deletedAt: null } }),
    ]);
    if (!org || channelCount + own.added.length > org.maxChannels) {
      throw new PortalConnectError(403, 'no_room');
    }
    // Held until here so the client can tick fewer Pages; taken once, so two clicks save once.
    if (!(await metaPagesPendingStore.consume(owner, identifier))) {
      throw new PortalConnectError(400, 'expired');
    }
    await persistConnectedAccounts(
      organizationId,
      identifier,
      getProviderOrThrow(identifier),
      own.accounts.map(fromPendingAccount),
      customerId
    );
  },

  async setDisabled(organizationId: string, id: string, disabled: boolean): Promise<void> {
    const integration = await integrationRepository.findById(organizationId, id);
    if (!integration) {
      throw new HttpError(404, 'Channel not found');
    }
    await integrationRepository.setDisabled(integration.id, disabled);
    
    await logAudit({
      action: disabled ? 'integration.disable' : 'integration.enable',
      targetType: 'integration',
      targetId: integration.id,
      metadata: { disabled }
    });
  },

  // Hidden at once; the worker then deletes the channel, its posts and its saved numbers for good.
  async remove(organizationId: string, id: string): Promise<void> {
    const integration = await integrationRepository.findById(organizationId, id);
    if (!integration) {
      throw new HttpError(404, 'Channel not found');
    }

    // Stop Meta webhook deliveries for this Page before the token is discarded.
    if (
      integration.providerIdentifier === 'facebook' ||
      integration.providerIdentifier === 'instagram'
    ) {
      try {
        const pageToken = decrypt(integration.accessToken);
        const settings = integration.additionalSettings as { facebookPageId?: string } | null;
        const pageId =
          integration.providerIdentifier === 'facebook'
            ? integration.internalId
            : (settings?.facebookPageId ?? null);
        await tryUnsubscribePageBeforeDisconnect(pageId, pageToken);
      } catch (error) {
        console.warn(
          `[meta] could not unsubscribe webhooks before disconnect for ${integration.id}:`,
          error instanceof Error ? error.message : error
        );
      }
    }

    await notifyProviderOfDisconnect(integration);

    await integrationRepository.softDelete(integration.id);
    await getIntegrationQueue().add(INTEGRATION_JOB.deleteData, { integrationId: integration.id });
    
    await logAudit({
      action: 'integration.remove',
      targetType: 'integration',
      targetId: integration.id,
    });
  },

  // Returns a usable access token, refreshing it first when it is about to expire.
  // If the refresh fails the channel is flagged so the user is asked to reconnect.
  async getAccessToken(integration: SocialIntegration): Promise<string> {
    const expiresSoon =
      integration.tokenExpiration !== null &&
      integration.tokenExpiration.getTime() - Date.now() < REFRESH_BUFFER_MS;

    if (!expiresSoon) {
      return decrypt(integration.accessToken);
    }
    return refreshAccessToken(integration);
  },

  // Background job: renews tokens before they expire so channels stay usable
  // even when nothing is scheduled for a while.
  async refreshExpiringTokens(): Promise<{ refreshed: number; failed: number }> {
    const integrations = await integrationRepository.findExpiring(
      new Date(Date.now() + TOKEN_REFRESH_WINDOW_MS)
    );

    let refreshed = 0;
    let failed = 0;
    for (const integration of integrations) {
      // Without a refresh token the current one keeps working until it expires.
      if (!integration.refreshToken && integration.tokenExpiration! > new Date()) {
        continue;
      }
      try {
        await refreshAccessToken(integration);
        refreshed += 1;
      } catch (error) {
        failed += 1;
        console.error(`[social] could not refresh the token of ${integration.id}`, error);
      }
    }
    return { refreshed, failed };
  },
};

/** Best effort: a channel is always removed, whatever the platform answers. */
async function notifyProviderOfDisconnect(integration: SocialIntegration): Promise<void> {
  const provider = integrationRegistry.get(integration.providerIdentifier);
  if (!provider?.onDisconnect) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      provider.onDisconnect({
        internalId: integration.internalId,
        accessToken: decrypt(integration.accessToken),
        refreshToken: integration.refreshToken ? decrypt(integration.refreshToken) : null,
        settings: settingsObject(integration.additionalSettings),
      }),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), DISCONNECT_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.warn(
      `[social] ${provider.name} could not be told that ${integration.id} was removed:`,
      error instanceof Error ? error.message : error
    );
  } finally {
    clearTimeout(timer);
  }
}

async function refreshAccessToken(integration: SocialIntegration): Promise<string> {
  const provider = getProviderOrThrow(integration.providerIdentifier);

  if (!integration.refreshToken) {
    await integrationRepository.markRefreshNeeded(integration.id);
    throw new RefreshTokenError(provider.identifier, `${integration.name} must be reconnected`);
  }

  try {
    const details = await provider.refreshToken(decrypt(integration.refreshToken));
    await integrationRepository.updateTokens(integration.id, toTokenFields(details));
    return details.accessToken;
  } catch (error) {
    // A platform outage says nothing about the token: the hourly job tries again.
    if (error instanceof ProviderError && !(error instanceof TransientProviderError)) {
      await integrationRepository.markRefreshNeeded(integration.id);
    }
    throw error;
  }
}
