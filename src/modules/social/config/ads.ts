/** Date ranges offered on the Ads page: the last N days with today, like every other page. */
export const ADS_DATE_PRESETS = [
  { value: 'last_7d', label: '7 days', days: 7 },
  { value: 'last_30d', label: '30 days', days: 30 },
  { value: 'last_90d', label: '90 days', days: 90 },
] as const;

export type AdsDatePreset = (typeof ADS_DATE_PRESETS)[number]['value'];

export const ADS_DEFAULT_DATE_PRESET: AdsDatePreset = 'last_30d';

export function adsPresetDays(preset: AdsDatePreset): number {
  return ADS_DATE_PRESETS.find((item) => item.value === preset)?.days ?? 30;
}

/** Status filter on the Ads page (client-side; Meta effective_status). */
export const ADS_STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
] as const;

export type AdsStatusFilter = (typeof ADS_STATUS_FILTERS)[number]['value'];

export const ADS_DEFAULT_STATUS_FILTER: AdsStatusFilter = 'all';

const PAUSED_STATUSES = new Set(['PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED']);

export function matchesAdsStatusFilter(status: string, filter: AdsStatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return status === 'ACTIVE';
  return PAUSED_STATUSES.has(status);
}

/** "Learning" filter for campaigns, ad sets and ads: running, but with few impressions so far. */
export function isAdsLearning(row: { status: string; impressions: number | null }): boolean {
  if (row.status.includes('LEARNING')) return true;
  const impressions = row.impressions ?? 0;
  return row.status === 'ACTIVE' && impressions > 0 && impressions < 5000;
}

/** Meta action types counted as a lead (lead forms, Messenger/Instagram lead forms, pixel leads). */
export const ADS_LEAD_ACTION_TYPES = [
  'lead',
  'onsite_conversion.lead_grouped',
  'offsite_conversion.fb_pixel_lead',
] as const;

/** Currencies that Meta counts in whole units; every other amount comes in hundredths (paise, cents). */
const META_WHOLE_UNIT_CURRENCIES = new Set([
  'CLP',
  'COP',
  'CRC',
  'HUF',
  'IDR',
  'ISK',
  'JPY',
  'KRW',
  'PYG',
  'TWD',
  'VND',
]);

/**
 * A budget or balance as Meta sends it (paise for INR) in the currency people read (rupees).
 * Insight `spend` does not need this: Meta already sends it in rupees.
 */
export function fromMetaMinorUnits(amount: number, currency: string): number {
  return META_WHOLE_UNIT_CURRENCIES.has(currency.toUpperCase()) ? amount : amount / 100;
}

export function isPausedAdsStatus(status: string): boolean {
  return PAUSED_STATUSES.has(status);
}

/** The period of the same length that ends the day before `since`. */
export function previousAdsRange(range: { since: string; until: string }): {
  since: string;
  until: string;
} {
  const shift = (day: string, days: number) => {
    const value = new Date(`${day}T00:00:00.000Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  };
  const length = (Date.parse(range.until) - Date.parse(range.since)) / 86_400_000 + 1;
  const days = Math.max(1, Math.round(length));
  return { since: shift(range.since, -days), until: shift(range.since, -1) };
}
