import 'server-only';
import { lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { organizationScope } from '@/shared/server/client-scope';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { isPortalAdSpendVisible, parsePortalTabsConfig } from '../../config/portal-tabs';
import { moneyParts, type MoneyPart } from '../../lib/money-parts';
import { accountsWithNumbers, isRunningAccount } from '../ads/ads-coverage';
import type { PortalSession } from '../approvals/approval.service';
import { googleAdsService } from '../google-ads/google-ads.service';

export type PortalAdsCampaign = {
  name: string;
  spend: number | null;
  currency: string;
  impressions: number;
  clicks: number;
  /** On Google every result the account counts, on Meta only leads. */
  leads: number;
  /** Null on Google, which does not tell sales from other results. */
  purchases: number | null;
};

export type PortalAdsSummary = {
  since: string;
  until: string;
  showSpend: boolean;
  meta: {
    accounts: { name: string; currency: string }[];
    /** Null when hidden or in several currencies; `spendParts` has one amount per currency. */
    spend: number | null;
    spendParts: MoneyPart[];
    /** Null, like the rest, while no account was read to the end yet: that is not zero. */
    impressions: number | null;
    clicks: number | null;
    leads: number | null;
    purchases: number | null;
    costPerLead: number | null;
    campaigns: PortalAdsCampaign[];
    /** An account in use has no numbers yet, so it is not in here. */
    incomplete: boolean;
  };
  google: {
    accounts: { name: string; currency: string }[];
    spend: number | null;
    /** Null, like the rest, while there are no numbers for these dates: that is not zero. */
    impressions: number | null;
    clicks: number | null;
    conversions: number | null;
    campaigns: PortalAdsCampaign[];
    /** When Google was last read for these numbers. */
    readAt: string | null;
    /** For the client to read: never what Google's API said. */
    error: string | null;
  };
};

export const portalAdsService = {
  async summary(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    opts?: { showSpend?: boolean; days?: number }
  ): Promise<PortalAdsSummary> {
    const window = lastDays(opts?.days ?? 30, await orgTimeZone(session.organizationId));
    const date = { gte: window.from, lte: window.to };

    const customer = await prisma.socialCustomer.findFirst({
      where: {
        id: session.customerId,
        organizationId: session.organizationId,
        deletedAt: null,
      },
      select: { portalTabs: true },
    });

    const [metaAccounts, googleAccounts] = await Promise.all([
      prisma.adAccount.findMany({
        where: {
          organizationId: session.organizationId,
          customerId: session.customerId,
          isAgencyAccount: false,
        },
        select: { id: true, name: true, currency: true, status: true },
        orderBy: { name: 'asc' },
      }),
      prisma.socialGoogleAdsAccount.findMany({
        where: {
          organizationId: session.organizationId,
          customerId: session.customerId,
        },
        select: { name: true, currency: true, googleCustomerId: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    const showSpend =
      opts?.showSpend !== undefined
        ? opts.showSpend
        : isPortalAdSpendVisible({ portalTabs: parsePortalTabsConfig(customer?.portalTabs) });

    // A first read that failed or still runs can have left a part of its rows.
    const withNumbers = await accountsWithNumbers(metaAccounts.map((row) => row.id));
    const readAccounts = metaAccounts.filter((row) => withNumbers.has(row.id));
    const accountIds = readAccounts.map((row) => row.id);
    const metaUnknown = metaAccounts.length > 0 && accountIds.length === 0;
    let spend: number | null = showSpend && !metaUnknown ? 0 : null;
    let spendParts: MoneyPart[] = [];
    let impressions: number | null = metaUnknown ? null : 0;
    let clicks: number | null = metaUnknown ? null : 0;
    let leads: number | null = metaUnknown ? null : 0;
    let purchases: number | null = metaUnknown ? null : 0;
    const campaigns: PortalAdsCampaign[] = [];

    if (accountIds.length > 0) {
      const [totals, byCampaign] = await Promise.all([
        prisma.adInsightDaily.groupBy({
          by: ['adAccountId'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date,
          },
          _sum: {
            spend: true,
            impressions: true,
            clicks: true,
            leads: true,
            purchases: true,
          },
        }),
        prisma.adInsightDaily.groupBy({
          by: ['adAccountId', 'entityId'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date,
          },
          _sum: {
            spend: true,
            impressions: true,
            clicks: true,
            leads: true,
            purchases: true,
          },
          orderBy: { _sum: { spend: 'desc' } },
          take: 10,
        }),
      ]);

      if (showSpend) {
        spendParts = moneyParts(
          readAccounts.map(({ id, currency }) => ({
            currency,
            amount: Number(totals.find((row) => row.adAccountId === id)?._sum.spend ?? 0),
          }))
        );
        // Rupees are never added to dollars.
        spend = spendParts.length === 1 ? spendParts[0].amount : null;
      }
      const add = (key: 'impressions' | 'clicks' | 'leads' | 'purchases') =>
        totals.reduce((sum, row) => sum + Number(row._sum[key] ?? 0), 0);
      impressions = add('impressions');
      clicks = add('clicks');
      leads = add('leads');
      purchases = add('purchases');

      const entityIds = byCampaign.map((row) => row.entityId);
      const names = entityIds.length
        ? await prisma.adEntity.findMany({
            where: {
              adAccountId: { in: accountIds },
              level: 'campaign',
              externalId: { in: entityIds },
            },
            select: { externalId: true, name: true },
          })
        : [];
      const nameById = new Map(names.map((row) => [row.externalId, row.name]));

      for (const row of byCampaign) {
        campaigns.push({
          name: nameById.get(row.entityId) ?? 'Campaign',
          spend: showSpend ? Number(row._sum.spend ?? 0) : null,
          currency: metaAccounts.find((a) => a.id === row.adAccountId)?.currency ?? 'INR',
          impressions: Number(row._sum.impressions ?? 0),
          clicks: row._sum.clicks ?? 0,
          leads: row._sum.leads ?? 0,
          purchases: row._sum.purchases ?? 0,
        });
      }
    }

    const costPerLead =
      showSpend && spend != null && leads ? Math.round((spend / leads) * 100) / 100 : null;

    let googleSpend: number | null = showSpend ? 0 : null;
    let googleImpressions: number | null = 0;
    let googleClicks: number | null = 0;
    let googleConversions: number | null = 0;
    const googleCampaigns: PortalAdsCampaign[] = [];
    let googleReadAt: string | null = null;
    let googleError: string | null = null;

    if (googleAccounts.length > 0) {
      const scope = organizationScope(session.organizationId, session.customerId);
      try {
        // The saved numbers of the first linked account; never expose googleCustomerId.
        const overview = await googleAdsService.overview(
          scope,
          googleAccounts[0]!.googleCustomerId,
          {
            mode: 'range',
            since: window.fromDay,
            until: window.toDay,
          }
        );
        if (overview.savedFrom)
          throw new Error(`the days before ${overview.savedFrom} are missing`);
        googleReadAt = overview.readAt;
        if (showSpend) googleSpend = overview.totals.spend;
        googleImpressions = overview.totals.impressions;
        googleClicks = overview.totals.clicks;
        googleConversions = overview.totals.leads;
        for (const campaign of overview.campaigns.slice(0, 10)) {
          googleCampaigns.push({
            name: campaign.name,
            spend: showSpend ? campaign.spend : null,
            currency: googleAccounts[0]!.currency,
            impressions: campaign.impressions,
            clicks: campaign.clicks,
            leads: campaign.leads,
            purchases: null,
          });
        }
      } catch (error) {
        console.warn(
          `[portal-ads] no Google numbers for ${session.customerId}: ${error instanceof Error ? error.message : 'unknown'}`
        );
        googleError = 'The Google Ads numbers are not here right now.';
        googleSpend = googleImpressions = googleClicks = googleConversions = null;
      }
    }

    return {
      since: window.fromDay,
      until: window.toDay,
      showSpend,
      meta: {
        accounts: metaAccounts.map((row) => ({ name: row.name, currency: row.currency })),
        spend,
        spendParts,
        impressions,
        clicks,
        leads,
        purchases,
        costPerLead,
        campaigns,
        incomplete:
          metaUnknown ||
          metaAccounts.some((row) => !withNumbers.has(row.id) && isRunningAccount(row)),
      },
      google: {
        accounts: googleAccounts.map((row) => ({ name: row.name, currency: row.currency })),
        spend: googleSpend,
        impressions: googleImpressions,
        clicks: googleClicks,
        conversions: googleConversions,
        campaigns: googleCampaigns,
        readAt: googleReadAt,
        error: googleError,
      },
    };
  },
};
