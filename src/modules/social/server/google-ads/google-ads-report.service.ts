import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type {
  GoogleAdsReport,
  GoogleAdsReportRows,
  GoogleAdsReportView,
  GoogleAdsSplitRow,
} from '../../types/google-ads';
import { adsRange } from '../ads/ads-range';
import type { AdsOverviewDateQuery } from '../ads/ads.schema';
import {
  findGoogleAdsAccount,
  GoogleAdsError,
  normalizeStatus,
  num,
  openGoogleAdsAccount,
  readForSaving,
  type GaqlRow,
  type GoogleAdsRun as Run,
  type GoogleReadOptions,
  type Metrics,
} from './google-ads-client';
import { googleAdsStop, leadsReadLately } from './google-ads-limits';
import { savedOrAsk } from './google-ads-sync';

/*
 * The extra tables of a Google Ads account, one per call. The answer is saved, and Google is asked
 * again when somebody opens it a day later or presses Refresh. Form answers are the exception: they
 * are never saved. Fields and the pages that confirm them: docs/GOOGLE_ADS_SETUP.md.
 */

const ROWS = 500;
/** For rows that are added up here first: high enough for whole sums, and still an end. */
const ROWS_TO_ADD_UP = 10_000;
const PLACES = 100;
const LEADS = 200;
const MICROS = 1_000_000;
const NUMBERS = 'metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions';

type Table<V extends GoogleAdsReportView> = Pick<GoogleAdsReport<V>, 'rows' | 'note'>;
type Report<V extends GoogleAdsReportView> = Promise<Table<V>>;

/**
 * For the second question of a table: without it when Google refuses the question, but not when a
 * limit or a broken connection stopped it. That answer would be saved for a day.
 */
const unlessRefused = (error: unknown): null => {
  if (error instanceof GoogleAdsError && error.googleStatus < 500) return null;
  throw error;
};

const perConversion = (spend: number, conversions: number) =>
  conversions > 0 ? spend / conversions : null;

function numbers(metrics: Metrics | undefined) {
  const spend = num(metrics?.costMicros) / MICROS;
  const conversions = num(metrics?.conversions);
  return {
    spend,
    impressions: num(metrics?.impressions),
    clicks: num(metrics?.clicks),
    conversions,
    costPerConversion: perConversion(spend, conversions),
  };
}

const more = (rows: unknown[], limit = ROWS) =>
  rows.length >= limit ? `Only the ${limit} with the most spend.` : null;

const notes = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(' ') || null;

const inAdGroup = (row: GaqlRow) => ({
  campaignId: row.campaign?.id ?? '',
  campaignName: row.campaign?.name ?? '',
  adGroupId: row.adGroup?.id ?? '',
  adGroupName: row.adGroup?.name ?? '',
});

/** Google gives a row per campaign or ad group: adds up the ones with the same key, its label too. */
function addUp(rows: GaqlRow[], keyOf: (row: GaqlRow) => string): GoogleAdsSplitRow[] {
  const sums = new Map<string, GoogleAdsSplitRow>();
  for (const row of rows) {
    const key = keyOf(row);
    const add = numbers(row.metrics);
    const sum = sums.get(key);
    if (!sum) {
      sums.set(key, { key, label: key, ...add });
      continue;
    }
    sum.spend += add.spend;
    sum.impressions += add.impressions;
    sum.clicks += add.clicks;
    sum.conversions += add.conversions;
    sum.costPerConversion = perConversion(sum.spend, sum.conversions);
  }
  return [...sums.values()].sort((a, b) => b.spend - a.spend);
}

/** "MAXIMIZE_CLICKS" as "Maximize clicks". New values of Google then show up readable as well. */
function words(value: string | undefined): string {
  const text = (value ?? 'UNKNOWN').replaceAll('_', ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DEVICES: Record<string, string> = {
  MOBILE: 'Phones',
  DESKTOP: 'Computers',
  TABLET: 'Tablets',
  CONNECTED_TV: 'TV screens',
};

/** "AGE_RANGE_25_34" as "25 to 34". */
function ageLabel(range: string | undefined): string {
  const [, from, to] = range?.match(/^AGE_RANGE_(\d+)_(\d+|UP)$/) ?? [];
  if (!from) return 'Unknown';
  return to === 'UP' ? `${from} and older` : `${from} to ${to}`;
}

const GENDERS: Record<string, string> = { FEMALE: 'Women', MALE: 'Men' };

const lastPart = (resourceName: string) => resourceName.split('/').pop() ?? '';

async function placeRows(run: Run, during: string): Report<'places'> {
  const rows = await run(
    `SELECT segments.geo_target_city, ${NUMBERS} FROM geographic_view WHERE ${during} ORDER BY metrics.cost_micros DESC LIMIT ${ROWS_TO_ADD_UP}`
  );
  const all = addUp(rows, (row) => lastPart(row.segments?.geoTargetCity ?? ''));
  const places = all.slice(0, PLACES);
  const ids = places.map((place) => place.key).filter((id) => /^\d+$/.test(id));
  const named = ids.length
    ? await run(
        `SELECT geo_target_constant.id, geo_target_constant.canonical_name FROM geo_target_constant WHERE geo_target_constant.id IN (${ids.join(', ')})`
      )
    : [];
  const names = new Map(
    named.map(({ geoTargetConstant: place }) => [String(place?.id), place?.canonicalName])
  );
  return {
    rows: places.map((place) => ({
      ...place,
      // Google writes "Jaipur,Rajasthan,India".
      label: names.get(place.key)?.split(',').join(', ') ?? 'City not known',
    })),
    note: notes(
      all.length > PLACES && `Only the ${PLACES} with the most spend.`,
      rows.length >= ROWS_TO_ADD_UP &&
        'Google has more rows than are read here, so the numbers of a city can be too low.'
    ),
  };
}

/**
 * Asked twice: Google drops every search without a keyword (Dynamic Search Ads, Shopping) as soon as
 * a query has the keyword in it. The numbers come from the first query only.
 */
async function searchTermRows(run: Run, during: string): Report<'search_terms'> {
  const [rows, matched] = await Promise.all([
    run(
      `SELECT search_term_view.search_term, search_term_view.status, campaign.id, campaign.name, ad_group.id, ad_group.name, ${NUMBERS} FROM search_term_view WHERE ${during} ORDER BY metrics.cost_micros DESC LIMIT ${ROWS}`
    ),
    // The terms stay when Google refuses this one.
    run(
      `SELECT search_term_view.search_term, segments.keyword.info.text, segments.keyword.info.match_type, ad_group.id, metrics.cost_micros FROM search_term_view WHERE ${during} ORDER BY metrics.cost_micros DESC LIMIT ${ROWS_TO_ADD_UP}`
    ).catch(unlessRefused),
  ]);
  const keyOf = (row: GaqlRow) => JSON.stringify([row.adGroup?.id, row.searchTermView?.searchTerm]);
  // Most spend first, so the first keyword of a term is the one to show.
  const keywordsOf = new Map<string, GaqlRow[]>();
  for (const row of matched ?? []) {
    const key = keyOf(row);
    keywordsOf.set(key, [...(keywordsOf.get(key) ?? []), row]);
  }
  return {
    rows: rows.map((row) => {
      const keywords = keywordsOf.get(keyOf(row)) ?? [];
      const top = keywords[0]?.segments?.keyword?.info;
      return {
        ...numbers(row.metrics),
        ...inAdGroup(row),
        term: row.searchTermView?.searchTerm ?? '',
        keyword: top?.text ?? null,
        matchType: top?.matchType ?? null,
        moreKeywords: Math.max(keywords.length - 1, 0),
        status: row.searchTermView?.status ?? 'UNKNOWN',
      };
    }),
    note: notes(
      more(rows),
      !matched && 'Google did not give the keywords just now.',
      'Search terms of Performance Max campaigns are not listed here.'
    ),
  };
}

async function campaignRows(run: Run, during: string): Report<'campaigns'> {
  const from = `FROM campaign WHERE ${during} AND campaign.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT ${ROWS}`;
  const [rows, shares] = await Promise.all([
    run(
      `SELECT campaign.id, campaign.name, campaign.status, campaign.bidding_strategy_type, campaign_budget.explicitly_shared, ${NUMBERS}, metrics.conversions_value, metrics.conversions_value_per_cost, metrics.conversions_from_interactions_rate ${from}`
    ),
    // Search campaigns only. Asked apart, so the other numbers stay when Google refuses this.
    run(
      `SELECT campaign.id, metrics.cost_micros, metrics.search_impression_share, metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share ${from}`
    ).catch(unlessRefused),
  ]);
  const shareOf = new Map((shares ?? []).map((row) => [row.campaign?.id, row.metrics]));
  return {
    rows: rows.map((row) => {
      const share = shareOf.get(row.campaign?.id);
      const own = numbers(row.metrics);
      return {
        ...own,
        id: row.campaign?.id ?? '',
        name: row.campaign?.name ?? '(unnamed)',
        status: normalizeStatus(row.campaign?.status),
        conversionValue: num(row.metrics?.conversionsValue),
        roas: own.spend > 0 ? num(row.metrics?.conversionsValuePerCost) : null,
        conversionRate: own.clicks > 0 ? num(row.metrics?.conversionsFromInteractionsRate) : null,
        bidStrategy: row.campaign?.biddingStrategyType
          ? words(row.campaign.biddingStrategyType)
          : null,
        sharedBudget: row.campaignBudget?.explicitlyShared ?? null,
        impressionShare: share?.searchImpressionShare ?? null,
        lostToBudget: share?.searchBudgetLostImpressionShare ?? null,
        lostToRank: share?.searchRankLostImpressionShare ?? null,
      };
    }),
    note: shares ? more(rows) : 'Google did not give the impression shares just now.',
  };
}

async function conversionRows(run: Run, during: string): Report<'conversions'> {
  // No spend here: Google's docs show this split for conversions and their value only.
  const rows = await run(
    `SELECT campaign.id, segments.conversion_action_name, segments.conversion_action_category, metrics.conversions, metrics.conversions_value FROM campaign WHERE ${during}`
  );
  const actions = new Map<string, GoogleAdsReportRows['conversions']>();
  for (const { segments, metrics } of rows) {
    const action = segments?.conversionActionName ?? '(unnamed)';
    const category = words(segments?.conversionActionCategory);
    const key = JSON.stringify([action, category]);
    const sum = actions.get(key) ?? { action, category, conversions: 0, value: 0 };
    sum.conversions += num(metrics?.conversions);
    sum.value += num(metrics?.conversionsValue);
    actions.set(key, sum);
  }
  return {
    rows: [...actions.values()].sort((a, b) => b.conversions - a.conversions),
    note: null,
  };
}

async function recommendationRows(run: Run): Report<'recommendations'> {
  const rows = await run(
    `SELECT recommendation.type, recommendation.campaign, recommendation.campaigns, recommendation.dismissed, recommendation.impact FROM recommendation LIMIT ${ROWS}`
  );
  return {
    rows: rows
      .map((row) => row.recommendation)
      .filter((item) => item && !item.dismissed)
      .map((item) => {
        const { baseMetrics: now, potentialMetrics: then } = item?.impact ?? {};
        const change = (key: 'clicks' | 'conversions' | 'costMicros') =>
          num(then?.[key]) - num(now?.[key]);
        const campaigns = [item?.campaign, ...(item?.campaigns ?? [])];
        return {
          type: words(item?.type),
          campaignIds: [...new Set(campaigns.filter((name) => name !== undefined).map(lastPart))],
          effect:
            now && then
              ? {
                  clicks: change('clicks'),
                  spend: change('costMicros') / MICROS,
                  conversions: change('conversions'),
                }
              : null,
        };
      }),
    note: rows.length >= ROWS ? `Only the first ${ROWS}.` : null,
  };
}

/** Straight from Google to the screen: personal data, so it is not stored or logged here. */
async function leadRows(run: Run): Report<'leads'> {
  const rows = await run(
    `SELECT lead_form_submission_data.id, lead_form_submission_data.submission_date_time, lead_form_submission_data.lead_form_submission_fields, lead_form_submission_data.custom_lead_form_submission_fields, campaign.name FROM lead_form_submission_data ORDER BY lead_form_submission_data.submission_date_time DESC LIMIT ${LEADS}`
  );
  return {
    rows: rows.map(({ leadFormSubmissionData: lead, campaign }) => ({
      id: lead?.id ?? '',
      submittedAt: lead?.submissionDateTime ?? null,
      campaignName: campaign?.name ?? null,
      answers: [
        ...(lead?.leadFormSubmissionFields ?? []).map((field) => ({
          question: words(field.fieldType),
          answer: field.fieldValue ?? '',
        })),
        ...(lead?.customLeadFormSubmissionFields ?? []).map((field) => ({
          question: field.questionText ?? '',
          answer: field.fieldValue ?? '',
        })),
      ],
    })),
    note: `The latest ${LEADS} at most, whatever dates are chosen above.`,
  };
}

const READERS: { [V in GoogleAdsReportView]: (run: Run, during: string) => Report<V> } = {
  search_terms: searchTermRows,
  async keywords(run, during) {
    const rows = await run(
      `SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.quality_info.quality_score, campaign.id, campaign.name, ad_group.id, ad_group.name, ${NUMBERS} FROM keyword_view WHERE ${during} AND ad_group_criterion.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT ${ROWS}`
    );
    return {
      rows: rows.map((row) => ({
        ...numbers(row.metrics),
        ...inAdGroup(row),
        // A criterion id is only unique inside its ad group.
        id: `${row.adGroup?.id}~${row.adGroupCriterion?.criterionId}`,
        text: row.adGroupCriterion?.keyword?.text ?? '',
        matchType: row.adGroupCriterion?.keyword?.matchType ?? 'UNKNOWN',
        status: normalizeStatus(row.adGroupCriterion?.status),
        qualityScore: row.adGroupCriterion?.qualityInfo?.qualityScore ?? null,
      })),
      note: more(rows),
    };
  },
  // No LIMIT on the next ones: a cut list would give wrong sums.
  async devices(run, during) {
    const rows = await run(
      `SELECT campaign.id, segments.device, ${NUMBERS} FROM campaign WHERE ${during}`
    );
    return {
      rows: addUp(rows, (row) => DEVICES[row.segments?.device ?? ''] ?? 'Other'),
      note: null,
    };
  },
  places: placeRows,
  async hours(run, during) {
    const rows = await run(
      `SELECT campaign.id, segments.hour, ${NUMBERS} FROM campaign WHERE ${during}`
    );
    return {
      rows: addUp(rows, (row) => `${String(row.segments?.hour ?? 0).padStart(2, '0')}:00`).sort(
        (a, b) => a.key.localeCompare(b.key)
      ),
      note: 'Hours are in the time zone of the ad account.',
    };
  },
  async ages(run, during) {
    const rows = await run(
      `SELECT ad_group_criterion.age_range.type, ${NUMBERS} FROM age_range_view WHERE ${during}`
    );
    return {
      rows: addUp(rows, (row) => ageLabel(row.adGroupCriterion?.ageRange?.type)),
      note: 'Only campaign types for which Google gives ages.',
    };
  },
  async genders(run, during) {
    const rows = await run(
      `SELECT ad_group_criterion.gender.type, ${NUMBERS} FROM gender_view WHERE ${during}`
    );
    return {
      rows: addUp(rows, (row) => GENDERS[row.adGroupCriterion?.gender?.type ?? ''] ?? 'Unknown'),
      note: 'Only campaign types for which Google gives genders.',
    };
  },
  campaigns: campaignRows,
  conversions: conversionRows,
  recommendations: recommendationRows,
  leads: leadRows,
};

export async function googleAdsReport<V extends GoogleAdsReportView>(
  scope: ClientScope,
  googleCustomerId: string,
  date: AdsOverviewDateQuery,
  view: V,
  { fresh, later }: GoogleReadOptions = {}
): Promise<GoogleAdsReport<V>> {
  if (view === 'leads') {
    const { row, run } = await openGoogleAdsAccount(scope, googleCustomerId);
    if (await googleAdsStop()) {
      throw new HttpError(429, 'The limit of Google Ads is reached. Look at the answers later.');
    }
    if ((await leadsReadLately(row.id)) && fresh) {
      throw new HttpError(429, 'Google was asked for them just now. Try again in a minute.');
    }
    const table = await READERS[view](run, '');
    return { ...table, readAt: new Date().toISOString(), refreshing: false, notice: null };
  }
  const row = await findGoogleAdsAccount(scope, googleCustomerId);
  const { since, until } = await adsRange(row.organizationId, date);
  const load = () =>
    readForSaving(row, (run) =>
      READERS[view](run, `segments.date BETWEEN '${since}' AND '${until}'`)
    );
  // The days themselves, so that "last 7 days" is another table tomorrow. Suggestions are as they
  // are now, whatever the dates.
  const dates = view === 'recommendations' ? '' : `${since}_${until}`;
  const { answer, info } = await savedOrAsk<Table<V>>(
    row,
    {
      organizationId: row.organizationId,
      provider: 'google_ads',
      accountId: row.id,
      kind: 'report',
      key: `${view}:${dates}`,
    },
    load,
    { fresh, later }
  );
  return { ...answer.payload, ...info };
}

/** After a change here: puts it into the saved tables too, so that they do not show the old state. */
export async function changeSavedRows<V extends Exclude<GoogleAdsReportView, 'leads'>>(
  accountId: string,
  view: V,
  change: (row: GoogleAdsReportRows[V]) => GoogleAdsReportRows[V]
): Promise<void> {
  const saved = await prisma.socialSavedAnswer.findMany({
    where: { provider: 'google_ads', accountId, kind: 'report', key: { startsWith: `${view}:` } },
    select: { id: true, payload: true },
  });
  for (const { id, payload } of saved) {
    const table = payload as unknown as Table<V> | null;
    if (!table) continue;
    const next = { ...table, rows: table.rows.map(change) };
    await prisma.socialSavedAnswer.updateMany({
      where: { id },
      data: { payload: next as unknown as Prisma.InputJsonValue },
    });
  }
}
