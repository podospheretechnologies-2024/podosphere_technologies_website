import type { AdsAdItem, AdsAdSetItem, AdsDailyPoint, AdsTotals } from '../../types/ads';
import type { GoogleAdsCampaignItem } from '../../types/google-ads';
import { normalizeStatus, num, type GoogleAdsRun, type Metrics } from './google-ads-client';

/*
 * For tests only: the overview as it was built live, five calls per page, until the numbers were
 * saved. The page from the database has to give the same.
 */

const ROW_LIMIT = 500;

function toTotals(metrics: Metrics | undefined): AdsTotals {
  const spend = num(metrics?.costMicros) / 1_000_000;
  const conversions = num(metrics?.conversions);
  return {
    spend,
    impressions: num(metrics?.impressions),
    reach: 0,
    clicks: num(metrics?.clicks),
    ctr: num(metrics?.ctr) * 100,
    cpc: num(metrics?.averageCpc) / 1_000_000,
    leads: Math.round(conversions * 100) / 100,
    costPerLead: conversions > 0 ? spend / conversions : null,
  };
}

function formatBudget(amount: number, currency: string): string {
  const formatted = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
  return `${formatted} Daily`;
}

export async function liveBuild(
  run: GoogleAdsRun,
  row: { currency: string },
  { since, until }: { since: string; until: string }
) {
  const during = `segments.date BETWEEN '${since}' AND '${until}'`;
  const metricFields =
    'metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.conversions';

  const [totalsRows, dailyRows, campaignRows, adGroupRows, adRows] = await Promise.all([
    run(`SELECT ${metricFields} FROM customer WHERE ${during}`),
    run(
      `SELECT segments.date, metrics.cost_micros, metrics.clicks FROM customer WHERE ${during} ORDER BY segments.date`
    ),
    run(
      `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, campaign_budget.explicitly_shared, ${metricFields} FROM campaign WHERE ${during} AND campaign.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT ${ROW_LIMIT}`
    ),
    run(
      `SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id, campaign.name, ${metricFields} FROM ad_group WHERE ${during} AND ad_group.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT ${ROW_LIMIT}`
    ),
    run(
      `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group.id, ad_group.name, campaign.id, campaign.name, ${metricFields} FROM ad_group_ad WHERE ${during} AND ad_group_ad.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT ${ROW_LIMIT}`
    ),
  ]);

  const daily: AdsDailyPoint[] = dailyRows.map((r) => ({
    date: r.segments?.date ?? '',
    spend: num(r.metrics?.costMicros) / 1_000_000,
    clicks: num(r.metrics?.clicks),
  }));

  const byActiveThenSpend = <T extends { status: string; spend: number }>(a: T, b: T) =>
    Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.spend - a.spend;

  const campaigns: GoogleAdsCampaignItem[] = campaignRows
    .map((r) => {
      const stats = toTotals(r.metrics);
      const budgetAmount = r.campaignBudget?.amountMicros
        ? num(r.campaignBudget.amountMicros) / 1_000_000
        : null;
      return {
        id: r.campaign?.id ?? '',
        name: r.campaign?.name ?? '(unnamed)',
        status: normalizeStatus(r.campaign?.status),
        objective: r.campaign?.advertisingChannelType ?? 'UNKNOWN',
        budgetAmount,
        budgetType: budgetAmount === null ? null : ('daily' as const),
        budgetLabel: budgetAmount === null ? null : formatBudget(budgetAmount, row.currency),
        sharedBudget: r.campaignBudget?.explicitlyShared ?? null,
        spend: stats.spend,
        impressions: stats.impressions,
        clicks: stats.clicks,
        ctr: stats.ctr,
        cpc: stats.cpc,
        leads: stats.leads,
        costPerLead: stats.costPerLead,
        landingPageViews: 0,
        reach: stats.reach || null,
        frequency: null,
        cpm: null,
        linkClicks: stats.clicks || null,
        startsAt: null,
        endsAt: null,
        attributionLabel: null,
        bidStrategyLabel: null,
        recommendations: 0,
      };
    })
    .sort(byActiveThenSpend);

  const adGroups: AdsAdSetItem[] = adGroupRows
    .map((r) => {
      const stats = toTotals(r.metrics);
      return {
        id: r.adGroup?.id ?? '',
        name: r.adGroup?.name ?? '(unnamed)',
        status: normalizeStatus(r.adGroup?.status),
        campaignId: r.campaign?.id ?? null,
        campaignName: r.campaign?.name ?? null,
        targeting: { ageMin: null, ageMax: null, locations: [], interests: [], behaviors: [] },
        spend: stats.spend,
        impressions: stats.impressions,
        clicks: stats.clicks,
        reach: stats.reach || null,
        frequency: null,
        cpm: null,
        ctr: stats.ctr,
        cpc: stats.cpc,
        linkClicks: stats.clicks || null,
        leads: stats.leads,
        costPerLead: stats.costPerLead,
        startsAt: null,
        endsAt: null,
        attributionLabel: null,
        bidStrategyLabel: null,
        recommendations: 0,
      };
    })
    .sort(byActiveThenSpend);

  const ads: AdsAdItem[] = adRows
    .map((r) => {
      const stats = toTotals(r.metrics);
      const rsa = r.adGroupAd?.ad?.responsiveSearchAd;
      const headline = rsa?.headlines?.[0]?.text ?? null;
      const id = r.adGroupAd?.ad?.id ?? '';
      return {
        id,
        name: r.adGroupAd?.ad?.name || headline || `Ad ${id}`,
        status: normalizeStatus(r.adGroupAd?.status),
        campaignId: r.campaign?.id ?? null,
        campaignName: r.campaign?.name ?? null,
        adsetId: r.adGroup?.id ?? null,
        adsetName: r.adGroup?.name ?? null,
        thumbnailUrl: null,
        primaryText: rsa?.descriptions?.[0]?.text ?? null,
        headline,
        description: rsa?.descriptions?.[1]?.text ?? null,
        spend: stats.spend,
        impressions: stats.impressions,
        clicks: stats.clicks,
        ctr: stats.ctr,
        cpc: stats.cpc,
        leads: stats.leads,
        costPerLead: stats.costPerLead,
        reach: stats.reach || null,
        frequency: null,
        cpm: null,
        linkClicks: stats.clicks || null,
        startsAt: null,
        endsAt: null,
        attributionLabel: null,
        bidStrategyLabel: null,
        recommendations: 0,
      };
    })
    .sort(byActiveThenSpend);

  return { totals: toTotals(totalsRows[0]?.metrics), daily, campaigns, adGroups, ads };
}
