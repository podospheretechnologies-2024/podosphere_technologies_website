import 'server-only';
import { encrypt, randomToken } from '@/shared/lib/crypto';
import { allowPrivatePortalUrl, getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { assertPublicUrl } from '@/shared/server/public-fetch';
import { apiClientService } from '../api-clients/api-client.service';
import { stopLeadSharing } from './lead-sharing';
import { opsAudit } from './ops-portal.audit';

/** The portal polls chat threads and syncs in chunks, far above the default 1000 calls a day. */
const PORTAL_KEY_DAILY_LIMIT = 100_000;

export interface PortalLinkStatus {
  connected: boolean;
  socialBaseUrl: string;
  portalBaseUrl: string | null;
  apiKeyPrefix: string | null;
  apiKeyActive: boolean;
  paymentRemindersFromPortal: boolean;
  lastEventAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

export interface PortalCredentials {
  status: PortalLinkStatus;
  /** Returned once, at connect / rotate. */
  apiKey: string;
  webhookSecret: string;
}

export async function normalizePortalBaseUrl(input: string): Promise<string> {
  const url = new URL(input);
  if (url.protocol !== 'https:' && getServerEnv().NODE_ENV === 'production') {
    throw new HttpError(400, 'The portal address must start with https://');
  }
  if (url.search || url.hash) {
    throw new HttpError(400, 'Enter the portal address without ? or #');
  }
  await assertPublicUrl(url, { allowPrivate: allowPrivatePortalUrl() });
  return url.toString().replace(/\/+$/, '');
}

async function unlinkAll(organizationId: string): Promise<void> {
  await prisma.socialCustomer.updateMany({
    where: { organizationId, opsPortalClientId: { not: null } },
    data: { opsPortalClientId: null },
  });
  await stopLeadSharing(organizationId);
}

export const portalLinkService = {
  find(organizationId: string) {
    return prisma.socialOpsPortalLink.findUnique({ where: { organizationId } });
  },

  async isLinked(organizationId: string): Promise<boolean> {
    return (await this.find(organizationId))?.status === 'active';
  },

  /** A portal is connected, but this client is not linked to a client there. */
  async isClientUnlinked(organizationId: string, customerId: string): Promise<boolean> {
    if (!(await this.isLinked(organizationId))) return false;
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { opsPortalClientId: true },
    });
    return customer !== null && !customer.opsPortalClientId;
  },

  async status(organizationId: string): Promise<PortalLinkStatus> {
    const link = await this.find(organizationId);
    const key = link
      ? await prisma.socialApiClient.findFirst({
          where: { id: link.apiClientId, organizationId },
          select: { tokenPrefix: true, status: true },
        })
      : null;
    return {
      connected: link?.status === 'active',
      socialBaseUrl: getServerEnv().APP_URL.replace(/\/+$/, ''),
      portalBaseUrl: link?.portalBaseUrl ?? null,
      apiKeyPrefix: key?.tokenPrefix ?? null,
      apiKeyActive: key?.status === 'active',
      paymentRemindersFromPortal: link?.paymentRemindersFromPortal ?? false,
      lastEventAt: link?.lastEventAt?.toISOString() ?? null,
      lastError: link?.lastError ?? null,
      updatedAt: link?.updatedAt.toISOString() ?? null,
    };
  },

  /** Connect or reconnect: a new key and secret every time, the previous key revoked. */
  async connect(input: {
    organizationId: string;
    baseUrl: string;
    actorUserId: string;
    actorRole: 'OWNER' | 'ADMIN' | 'MEMBER';
    impersonatorId?: string | null;
  }): Promise<PortalCredentials> {
    const { organizationId } = input;
    const portalBaseUrl = await normalizePortalBaseUrl(input.baseUrl);
    const previous = await this.find(organizationId);

    const key = await apiClientService.create(
      organizationId,
      {
        name: 'Operations portal',
        permissions: ['ops:sync', 'sso:issue'],
        dailyLimit: PORTAL_KEY_DAILY_LIMIT,
      },
      { allowInternal: true }
    );
    const webhookSecret = `whsec_${randomToken(32)}`;
    const data = {
      portalBaseUrl,
      webhookSecret: encrypt(webhookSecret),
      apiClientId: key.id,
      allowOwnerSso: input.actorRole === 'OWNER',
      status: 'active',
      lastError: null,
    };
    await prisma.socialOpsPortalLink.upsert({
      where: { organizationId },
      create: { organizationId, ...data },
      // Reminders were switched on for the old portal's bills, not a different portal's.
      update: {
        ...data,
        ...(previous && previous.portalBaseUrl !== portalBaseUrl
          ? { paymentRemindersFromPortal: false }
          : {}),
      },
    });
    // New keys for the same portal keep the linked clients. Any other connection starts with none.
    if (previous?.portalBaseUrl !== portalBaseUrl) await unlinkAll(organizationId);
    if (previous) {
      await prisma.socialApiClient.updateMany({
        where: { id: previous.apiClientId, organizationId },
        data: { status: 'revoked' },
      });
    }
    await opsAudit({
      organizationId,
      actorUserId: input.actorUserId,
      impersonatorId: input.impersonatorId,
      action: previous ? 'ops_portal.rotate' : 'ops_portal.connect',
      targetType: 'ops_portal_link',
      metadata: { portalBaseUrl },
    });

    return { status: await this.status(organizationId), apiKey: key.token, webhookSecret };
  },

  async rotate(input: {
    organizationId: string;
    actorUserId: string;
    actorRole: 'OWNER' | 'ADMIN' | 'MEMBER';
    impersonatorId?: string | null;
  }): Promise<PortalCredentials> {
    const link = await this.find(input.organizationId);
    if (!link) throw new HttpError(404, 'The Operations portal is not connected');
    return this.connect({ ...input, baseUrl: link.portalBaseUrl });
  },

  async setPaymentReminders(input: {
    organizationId: string;
    enabled: boolean;
    actorUserId: string;
    impersonatorId?: string | null;
  }): Promise<PortalLinkStatus> {
    const { organizationId, enabled } = input;
    const updated = await prisma.socialOpsPortalLink.updateMany({
      where: { organizationId },
      data: { paymentRemindersFromPortal: enabled },
    });
    if (updated.count === 0) throw new HttpError(404, 'The Operations portal is not connected');
    await opsAudit({
      organizationId,
      actorUserId: input.actorUserId,
      impersonatorId: input.impersonatorId,
      action: 'ops_portal.payment_reminders',
      targetType: 'ops_portal_link',
      metadata: { enabled },
    });
    return this.status(organizationId);
  },

  async disconnect(
    organizationId: string,
    actorUserId: string,
    impersonatorId?: string | null
  ): Promise<void> {
    const link = await this.find(organizationId);
    if (!link) return;
    await prisma.socialApiClient.updateMany({
      where: { id: link.apiClientId, organizationId },
      data: { status: 'revoked' },
    });
    await prisma.socialOpsPortalLink.deleteMany({ where: { organizationId } });
    await unlinkAll(organizationId);
    await opsAudit({
      organizationId,
      actorUserId,
      impersonatorId,
      action: 'ops_portal.disconnect',
      targetType: 'ops_portal_link',
    });
  },
};
