import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import {
  canPortalConnectNew,
  enabledPortalTabs,
  isPortalAdSpendVisible,
  orderedPortalTabs,
  parsePortalTabsConfig,
  portalTabLevel,
  portalTabs,
  type PortalAccessLevel,
  type PortalClientFlags,
  type PortalTabDefinition,
  type PortalTabId,
  type PortalTabsConfig,
} from '../../config/portal-tabs';
import { PortalConnectError } from '../integrations/portal-connect-error';
import type { UpdatePortalTabsBody } from './portal-tabs.schema';

export type PortalTabsSettingsDto = {
  config: PortalTabsConfig;
  flags: Omit<PortalClientFlags, 'portalTabs'>;
  /** Effective visibility after overrides + connection defaults. */
  effective: Record<string, boolean>;
  /** Effective access level per tab: off / view / act. */
  levels: Record<string, PortalAccessLevel>;
  /** All tab ids in this client's left-menu order. */
  order: PortalTabId[];
  /** The client may add new Facebook and Instagram accounts themselves. */
  connectNewChannels: boolean;
  adSpendVisible: boolean;
  /** Linked to a client in the agency's Operations portal. */
  opsPortalLinked: boolean;
  shareLeadsWithOpsPortal: boolean;
};

export type OrgPortalTabDefaultsDto = {
  exists: boolean;
  config: PortalTabsConfig | null;
};

const LEVEL_RANK: Record<PortalAccessLevel, number> = { off: 0, view: 1, act: 2 };

/** Clients whose new leads go to the Operations portal. */
export const sharingLeadsWhere = {
  portalTabs: { path: '$.shareLeadsWithOpsPortal', equals: true },
} satisfies Prisma.SocialCustomerWhereInput;

/** Clients who may add new social accounts themselves. */
const connectNewWhere = {
  portalTabs: { path: '$.connectNewChannels', equals: true },
} satisfies Prisma.SocialCustomerWhereInput;

export function portalTabsToJson(
  config: PortalTabsConfig
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  const hasTabs = config.tabs && Object.keys(config.tabs).length > 0;
  const hasOrder = config.order && config.order.length > 0;
  const hasCaps =
    config.adSpendVisible !== undefined ||
    config.connectNewChannels === true ||
    config.whatsappDailyCap !== undefined ||
    config.whatsappBroadcastNeedsApproval !== undefined ||
    config.shareLeadsWithOpsPortal === true;
  if (!hasTabs && !hasOrder && !hasCaps) return Prisma.DbNull;
  return {
    ...(hasTabs ? { tabs: config.tabs } : {}),
    ...(hasOrder ? { order: config.order } : {}),
    ...(config.adSpendVisible !== undefined ? { adSpendVisible: config.adSpendVisible } : {}),
    ...(config.connectNewChannels ? { connectNewChannels: true } : {}),
    ...(config.whatsappDailyCap !== undefined ? { whatsappDailyCap: config.whatsappDailyCap } : {}),
    ...(config.whatsappBroadcastNeedsApproval !== undefined
      ? { whatsappBroadcastNeedsApproval: config.whatsappBroadcastNeedsApproval }
      : {}),
    ...(config.shareLeadsWithOpsPortal ? { shareLeadsWithOpsPortal: true } : {}),
  } as Prisma.InputJsonValue;
}

async function loadFlags(
  organizationId: string,
  customerId: string,
  portalTabsRaw: unknown
): Promise<PortalClientFlags> {
  const [channels, metaAds, googleAds, shopify, whatsapp] = await Promise.all([
    prisma.socialIntegration.count({
      where: { organizationId, customerId, deletedAt: null },
    }),
    prisma.adAccount.count({
      where: { organizationId, customerId },
    }),
    prisma.socialGoogleAdsAccount.count({
      where: { organizationId, customerId },
    }),
    prisma.socialShopifyStore.count({
      where: { organizationId, customerId },
    }),
    prisma.socialWhatsAppConnection.count({
      where: { organizationId, customerId },
    }),
  ]);

  const hasAds = metaAds > 0 || googleAds > 0;
  return {
    hasChannels: channels > 0,
    hasAds,
    hasShopify: shopify > 0,
    hasLeadSources: hasAds || whatsapp > 0,
    hasWhatsApp: whatsapp > 0,
    portalTabs: parsePortalTabsConfig(portalTabsRaw),
  };
}

function toSettingsDto(flags: PortalClientFlags, opsPortalLinked: boolean): PortalTabsSettingsDto {
  const effective: Record<string, boolean> = {};
  const levels: Record<string, PortalAccessLevel> = {};
  for (const tab of portalTabs) {
    effective[tab.id] = tab.enabled(flags);
    levels[tab.id] = portalTabLevel(tab.id, flags);
  }
  return {
    config: flags.portalTabs ?? {},
    flags: {
      hasChannels: flags.hasChannels,
      hasAds: flags.hasAds,
      hasShopify: flags.hasShopify,
      hasLeadSources: flags.hasLeadSources,
      hasWhatsApp: flags.hasWhatsApp,
    },
    effective,
    levels,
    order: orderedPortalTabs(flags.portalTabs?.order).map((tab) => tab.id),
    connectNewChannels: flags.portalTabs?.connectNewChannels === true,
    adSpendVisible: isPortalAdSpendVisible(flags),
    opsPortalLinked,
    shareLeadsWithOpsPortal: flags.portalTabs?.shareLeadsWithOpsPortal === true,
  };
}

export const portalTabsService = {
  async getClientFlags(organizationId: string, customerId: string): Promise<PortalClientFlags> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { portalTabs: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');
    return loadFlags(organizationId, customerId, customer.portalTabs);
  },

  async listEnabledTabs(organizationId: string, customerId: string): Promise<PortalTabDefinition[]> {
    const flags = await this.getClientFlags(organizationId, customerId);
    return enabledPortalTabs(flags);
  },

  async getSettings(organizationId: string, customerId: string): Promise<PortalTabsSettingsDto> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { portalTabs: true, opsPortalClientId: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');
    const flags = await loadFlags(organizationId, customerId, customer.portalTabs);
    return toSettingsDto(flags, Boolean(customer.opsPortalClientId));
  },

  async updateSettings(
    organizationId: string,
    customerId: string,
    body: UpdatePortalTabsBody
  ): Promise<PortalTabsSettingsDto> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { id: true, portalTabs: true, opsPortalClientId: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');
    if (body.shareLeadsWithOpsPortal && !customer.opsPortalClientId) {
      throw new HttpError(400, 'Link this client in the Operations portal first.');
    }

    const current = parsePortalTabsConfig(customer.portalTabs) ?? {};
    const nextTabs = { ...(current.tabs ?? {}) };
    for (const [id, level] of Object.entries(body.tabs ?? {})) {
      if (level === null || level === undefined) delete nextTabs[id as PortalTabId];
      else nextTabs[id as PortalTabId] = level;
    }
    const next: PortalTabsConfig = {
      tabs: nextTabs,
      order: body.order ?? current.order,
      adSpendVisible:
        body.adSpendVisible !== undefined ? body.adSpendVisible : current.adSpendVisible,
      connectNewChannels: body.connectNewChannels ?? current.connectNewChannels,
      whatsappDailyCap:
        body.whatsappDailyCap === null
          ? undefined
          : body.whatsappDailyCap !== undefined
            ? body.whatsappDailyCap
            : current.whatsappDailyCap,
      whatsappBroadcastNeedsApproval:
        body.whatsappBroadcastNeedsApproval === null
          ? undefined
          : body.whatsappBroadcastNeedsApproval !== undefined
            ? body.whatsappBroadcastNeedsApproval
            : current.whatsappBroadcastNeedsApproval,
      shareLeadsWithOpsPortal: body.shareLeadsWithOpsPortal ?? current.shareLeadsWithOpsPortal,
    };

    await prisma.socialCustomer.update({
      where: { id: customerId },
      data: { portalTabs: portalTabsToJson(next) },
    });

    return this.getSettings(organizationId, customerId);
  },

  /**
   * Portal APIs: the session's client must have this tab at `need` or higher.
   * `view` = may read the tab, `act` = may change something on it.
   */
  async requireLevel(
    organizationId: string,
    customerId: string,
    tabId: PortalTabId,
    need: 'view' | 'act'
  ): Promise<void> {
    const flags = await this.getClientFlags(organizationId, customerId);
    const level = portalTabLevel(tabId, flags);
    if (LEVEL_RANK[level] >= LEVEL_RANK[need]) return;
    throw new HttpError(
      403,
      level === 'off'
        ? 'This section is not switched on for your account'
        : 'Your account can only view this section. Ask your agency to allow changes.'
    );
  },

  /** Adding a new account: the agency switched it on for this client (Portal control). */
  async requireConnectNew(organizationId: string, customerId: string): Promise<void> {
    if (canPortalConnectNew(await this.getClientFlags(organizationId, customerId))) return;
    throw new PortalConnectError(403, 'not_allowed');
  },

  /**
   * Copy one client's tab settings (levels, order, ad spend) onto other clients of the same org.
   * Lead sharing is not copied: every client keeps their own choice. The same goes for connecting
   * new accounts, unless an owner or admin copies (`copyConnectNew`).
   */
  async copySettings(
    organizationId: string,
    sourceCustomerId: string,
    targetClientIds: string[],
    { copyConnectNew }: { copyConnectNew: boolean }
  ): Promise<{ updated: number }> {
    const source = await prisma.socialCustomer.findFirst({
      where: { id: sourceCustomerId, organizationId, deletedAt: null },
      select: { portalTabs: true },
    });
    if (!source) throw new HttpError(404, 'Client not found');
    const targets = targetClientIds.filter((id) => id !== sourceCustomerId);
    if (targets.length === 0) return { updated: 0 };

    const config = parsePortalTabsConfig(source.portalTabs) ?? {};
    const having = async (choice: Prisma.SocialCustomerWhereInput) => {
      const rows = await prisma.socialCustomer.findMany({
        where: { id: { in: targets }, organizationId, deletedAt: null, ...choice },
        select: { id: true },
      });
      return new Set(rows.map((row) => row.id));
    };
    const sharing = await having(sharingLeadsWhere);
    const connecting = copyConnectNew ? null : await having(connectNewWhere);
    let updated = 0;
    for (const shareLeadsWithOpsPortal of [false, true]) {
      for (const own of connecting ? [false, true] : [null]) {
        const ids = targets.filter(
          (id) =>
            sharing.has(id) === shareLeadsWithOpsPortal &&
            (own === null || connecting?.has(id) === own)
        );
        if (ids.length === 0) continue;
        const connectNewChannels = own ?? config.connectNewChannels;
        const result = await prisma.socialCustomer.updateMany({
          where: { id: { in: ids }, organizationId, deletedAt: null },
          data: {
            portalTabs: portalTabsToJson({ ...config, connectNewChannels, shareLeadsWithOpsPortal }),
          },
        });
        updated += result.count;
      }
    }
    return { updated };
  },

  /** Org-wide default applied when creating new clients. Scoped to this organization only. */
  async getOrgDefaults(organizationId: string): Promise<OrgPortalTabDefaultsDto> {
    const org = await prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { portalTabDefaults: true },
    });
    if (!org) throw new HttpError(404, 'Organization not found');
    const config = parsePortalTabsConfig(org.portalTabDefaults);
    return { exists: config !== null, config };
  },

  /**
   * Store org default portal tab config (tabs / order / adSpend / WhatsApp caps).
   * Does not change existing clients — only new ones created after this.
   */
  async saveOrgDefaults(
    organizationId: string,
    config: PortalTabsConfig
  ): Promise<OrgPortalTabDefaultsDto> {
    const org = await prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!org) throw new HttpError(404, 'Organization not found');

    const stored = portalTabsToJson({
      ...(parsePortalTabsConfig(config) ?? config),
      shareLeadsWithOpsPortal: undefined,
    });
    await prisma.organization.update({
      where: { id: organizationId },
      data: { portalTabDefaults: stored },
    });
    return this.getOrgDefaults(organizationId);
  },

  /** Copy one client's current portalTabs into Organization.portalTabDefaults. */
  async saveClientAsOrgDefaults(
    organizationId: string,
    customerId: string
  ): Promise<OrgPortalTabDefaultsDto> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { portalTabs: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');
    return this.saveOrgDefaults(organizationId, parsePortalTabsConfig(customer.portalTabs) ?? {});
  },
};
