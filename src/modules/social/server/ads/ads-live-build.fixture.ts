import { zonedDayRange } from '@/shared/lib/metric-window';
import type {
  AdAccountItem,
  AdsAdItem,
  AdsAdSetItem,
  AdsCampaignItem,
  AdsDailyPoint,
  AdsLeadItem,
  AdsLiveAd,
  AdsReportLevel,
} from '../../types/ads';
import type { GraphList } from '../integrations/providers/meta/graph-client';
import { extraInsightFields, toExtraMetrics } from './ads-extra-metrics';
import {
  adsGraphGet,
  getPaged,
  insightDateParams,
  mapPool,
  PAGE_SIZE,
  withExtraFields,
} from './ads-graph';
import {
  adItemToLiveAd,
  budgetOf,
  creativeFields,
  formatAttribution,
  formatBidStrategy,
  formatEnds,
  insightExtras,
  landingPageViewsOf,
  leadsOf,
  num,
  parseTargeting,
  recommendationCounts,
  toTotals,
  type GraphAd,
  type GraphAdSet,
  type GraphCampaign,
  type GraphInsight,
  type GraphLead,
  type GraphRecommendation,
} from './ads-graph-map';

/*
 * Only for tests: the Ads page as it was built from live answers of Meta until December 2026. The
 * page from our database has to give the same numbers.
 */

const LEAD_FETCH_CONCURRENCY = 4;
const LEAD_ADS_LIMIT = 50;
const LEADS_PER_AD = 100;

async function fetchLeadsForAds(
  token: string,
  accountExternalId: string,
  ads: { id: string; name: string; adsetId: string | null; adsetName: string | null }[],
  insightLeadsByAd: Map<string, number>,
  period: { gte: Date; lt: Date }
): Promise<AdsLeadItem[]> {
  const candidates = ads
    .filter((ad) => (insightLeadsByAd.get(ad.id) ?? 0) > 0)
    .slice(0, LEAD_ADS_LIMIT);

  const batches = await mapPool(candidates, LEAD_FETCH_CONCURRENCY, async (ad) => {
    try {
      const result = await adsGraphGet<GraphList<GraphLead>>(
        token,
        `${ad.id}/leads`,
        {
          fields:
            'created_time,id,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,field_data',
          limit: LEADS_PER_AD,
        },
        accountExternalId
      );
      return result.data.map((lead) => ({
        id: lead.id,
        createdTime: lead.created_time ?? '',
        adId: lead.ad_id ?? ad.id,
        adName: lead.ad_name ?? ad.name,
        adsetId: lead.adset_id ?? ad.adsetId,
        adsetName: lead.adset_name ?? ad.adsetName,
        campaignId: lead.campaign_id ?? null,
        campaignName: lead.campaign_name ?? null,
        formId: lead.form_id ?? null,
        fields: (lead.field_data ?? []).map((field) => ({
          name: field.name,
          values: field.values ?? [],
        })),
      }));
    } catch {
      return [] as AdsLeadItem[];
    }
  });

  // Meta sends the newest leads of the ad, whatever dates are on screen.
  const leads = batches.flat().filter((lead) => {
    const created = Date.parse(lead.createdTime);
    return Number.isNaN(created) || (created >= +period.gte && created < +period.lt);
  });
  leads.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  return leads;
}

/** The page as it was built live, before the numbers came from our database. */
export async function liveOverview(
  account: AdAccountItem,
  token: string,
  range: { since: string; until: string },
  timeZone: string
) {
  const accountId = account.id;
  const dateParams = insightDateParams(range);
  const entityInsights = (level: AdsReportLevel) =>
    withExtraFields(
      `${level}_id,${level}_name,spend,impressions,reach,clicks,ctr,cpc,cpm,frequency,inline_link_clicks,actions`,
      extraInsightFields({ ranking: level === 'ad' }),
      (fields) =>
        getPaged<GraphInsight>(
          token,
          `${accountId}/insights`,
          { fields, level, ...dateParams, limit: PAGE_SIZE },
          accountId
        )
    );

  const [totals, daily, campaignInsights, adsetInsights, adInsights, campaigns, adSets, adsRaw] =
    await Promise.all([
      adsGraphGet<GraphList<GraphInsight>>(
        token,
        `${accountId}/insights`,
        {
          fields: 'spend,impressions,reach,clicks,ctr,cpc,actions',
          ...dateParams,
        },
        accountId
      ),
      getPaged<GraphInsight>(
        token,
        `${accountId}/insights`,
        { fields: 'spend,clicks', ...dateParams, time_increment: 1, limit: PAGE_SIZE },
        accountId
      ).then((data) => ({ data })),
      entityInsights('campaign').then((data) => ({ data })),
      entityInsights('adset')
        .then((data) => ({ data }))
        .catch(() => ({ data: [] as GraphInsight[] })),
      entityInsights('ad')
        .then((data) => ({ data }))
        .catch(() => ({ data: [] as GraphInsight[] })),
      getPaged<GraphCampaign>(
        token,
        `${accountId}/campaigns`,
        {
          fields:
            'name,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,bid_strategy',
          limit: PAGE_SIZE,
        },
        accountId
      ),
      getPaged<GraphAdSet>(
        token,
        `${accountId}/adsets`,
        {
          fields:
            'name,effective_status,campaign_id,campaign{name},targeting,start_time,end_time,daily_budget,lifetime_budget,bid_strategy,attribution_spec',
          limit: PAGE_SIZE,
        },
        accountId
      ),
      getPaged<GraphAd>(
        token,
        `${accountId}/ads`,
        {
          fields:
            'name,effective_status,campaign_id,adset_id,campaign{name},adset{name},creative{id,name,title,body,thumbnail_url,image_url,object_story_spec,asset_feed_spec}',
          limit: PAGE_SIZE,
        },
        accountId
      ),
    ]);

  const insightByCampaign = new Map(campaignInsights.data.map((row) => [row.campaign_id, row]));
  const insightByAdSet = new Map(adsetInsights.data.map((row) => [row.adset_id, row]));
  const insightByAd = new Map(
    adInsights.data
      .filter((row): row is GraphInsight & { ad_id: string } => Boolean(row.ad_id))
      .map((row) => [row.ad_id, row])
  );
  const recCounts = recommendationCounts(
    await getPaged<GraphRecommendation>(
      token,
      `${accountId}/recommendations`,
      { fields: 'object_ids,recommendation_type', limit: PAGE_SIZE },
      accountId
    ).catch(() => [] as GraphRecommendation[])
  );
  const attributionByCampaign = new Map<string, string | null>();
  for (const adset of adSets) {
    const campaignId = adset.campaign_id ?? adset.campaign?.id;
    if (!campaignId || attributionByCampaign.has(campaignId)) continue;
    attributionByCampaign.set(campaignId, formatAttribution(adset.attribution_spec));
  }

  const campaignItems: AdsCampaignItem[] = campaigns.map((campaign) => {
    const insight = insightByCampaign.get(campaign.id);
    const stats = toTotals(insight);
    const extras = insightExtras(insight);
    const budget = budgetOf(campaign, account.currency);
    return {
      id: campaign.id,
      name: campaign.name,
      status: campaign.effective_status,
      objective: campaign.objective,
      ...budget,
      spend: stats.spend,
      impressions: stats.impressions,
      clicks: stats.clicks,
      ctr: stats.ctr,
      cpc: stats.cpc,
      leads: stats.leads,
      costPerLead: stats.costPerLead,
      landingPageViews: landingPageViewsOf(insight?.actions),
      ...extras,
      startsAt: formatEnds(campaign.start_time),
      endsAt: formatEnds(campaign.stop_time),
      attributionLabel: attributionByCampaign.get(campaign.id) ?? null,
      bidStrategyLabel: formatBidStrategy(campaign.bid_strategy),
      recommendations: recCounts.get(campaign.id) ?? 0,
      extra: insight ? toExtraMetrics(insight) : null,
    };
  });
  campaignItems.sort(
    (a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.spend - a.spend
  );

  const adSetItems: AdsAdSetItem[] = adSets.map((adset) => {
    const insight = insightByAdSet.get(adset.id);
    const stats = toTotals(insight);
    const extras = insightExtras(insight);
    return {
      id: adset.id,
      name: adset.name,
      status: adset.effective_status,
      campaignId: adset.campaign_id ?? adset.campaign?.id ?? null,
      campaignName: adset.campaign?.name ?? null,
      ...budgetOf(adset, account.currency),
      targeting: parseTargeting(adset.targeting),
      spend: stats.spend,
      impressions: extras.reach != null || stats.impressions ? stats.impressions : null,
      clicks: insight ? stats.clicks : null,
      reach: extras.reach,
      frequency: extras.frequency,
      cpm: extras.cpm,
      ctr: insight ? stats.ctr : null,
      cpc: insight ? stats.cpc : null,
      linkClicks: extras.linkClicks,
      leads: stats.leads,
      costPerLead: stats.costPerLead,
      startsAt: formatEnds(adset.start_time),
      endsAt: formatEnds(adset.end_time),
      attributionLabel: formatAttribution(adset.attribution_spec),
      bidStrategyLabel: formatBidStrategy(adset.bid_strategy),
      recommendations: recCounts.get(adset.id) ?? 0,
      extra: insight ? toExtraMetrics(insight) : null,
    };
  });
  adSetItems.sort(
    (a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.spend - a.spend
  );

  const adItems: AdsAdItem[] = adsRaw.map((ad) => {
    const insight = insightByAd.get(ad.id);
    const stats = toTotals(insight);
    const extras = insightExtras(insight);
    const creative = creativeFields(ad.creative);
    const parent = adSets.find((item) => item.id === (ad.adset_id ?? ad.adset?.id));
    return {
      id: ad.id,
      name: ad.name,
      status: ad.effective_status,
      campaignId: ad.campaign_id ?? ad.campaign?.id ?? null,
      campaignName: ad.campaign?.name ?? null,
      adsetId: ad.adset_id ?? ad.adset?.id ?? null,
      adsetName: ad.adset?.name ?? null,
      thumbnailUrl: creative.thumbnailUrl,
      primaryText: creative.primaryText,
      headline: creative.headline,
      description: creative.description,
      spend: stats.spend,
      impressions: stats.impressions,
      clicks: stats.clicks,
      ctr: stats.ctr,
      cpc: stats.cpc,
      leads: stats.leads,
      costPerLead: stats.costPerLead,
      ...extras,
      startsAt: formatEnds(parent?.start_time),
      endsAt: formatEnds(parent?.end_time),
      attributionLabel: formatAttribution(parent?.attribution_spec),
      bidStrategyLabel: formatBidStrategy(parent?.bid_strategy),
      recommendations: recCounts.get(ad.id) ?? 0,
      extra: insight ? toExtraMetrics(insight) : null,
    };
  });
  adItems.sort(
    (a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.spend - a.spend
  );

  // Live grid uses every ACTIVE ad from the full paged list (count matches cards).
  const liveAds: AdsLiveAd[] = adItems
    .filter((ad) => ad.status === 'ACTIVE')
    .map(adItemToLiveAd)
    .sort((a, b) => b.spend - a.spend);

  const insightLeadsByAd = new Map(
    [...insightByAd.entries()].map(([id, row]) => [id, leadsOf(row.actions)])
  );
  const period = zonedDayRange(range.since, range.until, timeZone);
  const leads = await fetchLeadsForAds(
    token,
    accountId,
    adItems.map((ad) => ({
      id: ad.id,
      name: ad.name,
      adsetId: ad.adsetId,
      adsetName: ad.adsetName,
    })),
    insightLeadsByAd,
    period
  );

  const dailyPoints: AdsDailyPoint[] = daily.data.map((row) => ({
    date: row.date_start ?? '',
    spend: num(row.spend),
    clicks: num(row.clicks),
  }));

  return {
    account,
    since: range.since,
    until: range.until,
    totals: toTotals(totals.data[0]),
    daily: dailyPoints,
    campaigns: campaignItems,
    adSets: adSetItems,
    ads: adItems,
    leads,
    liveAds,
  };
}
