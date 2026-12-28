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

/**
 * The other way round: an amount a person typed, in the units Meta takes. Null when it is not a
 * usable amount: zero, negative, or with more decimals than the currency has.
 */
export function toMetaMinorUnits(amount: number, currency: string): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const units = META_WHOLE_UNIT_CURRENCIES.has(currency.toUpperCase()) ? amount : amount * 100;
  const whole = Math.round(units);
  // 19.99 * 100 is 1998.9999999999998, so allow the rounding of the computer and nothing more.
  if (!Number.isSafeInteger(whole) || whole < 1 || Math.abs(units - whole) > 1e-4) {
    return null;
  }
  return whole;
}

/** What to type instead when `toMetaMinorUnits` gives null. */
export function budgetAmountHint(currency: string): string {
  return META_WHOLE_UNIT_CURRENCIES.has(currency.toUpperCase())
    ? 'Enter a whole amount above 0.'
    : 'Enter an amount above 0, with at most 2 decimals.';
}

/** 1.0 = a daily budget can at most double, in one change and within 24 hours. */
export const ADS_MAX_BUDGET_INCREASE = 1.0;

/** Meta may start the learning phase again after a larger step than this. */
export const ADS_LEARNING_BUDGET_CHANGE = 0.2;

/** Buttons that Meta allows on an ad with a lead form. */
export const ADS_LEAD_BUTTONS = [
  { value: 'LEARN_MORE', label: 'Learn more' },
  { value: 'SIGN_UP', label: 'Sign up' },
  { value: 'GET_QUOTE', label: 'Get quote' },
  { value: 'APPLY_NOW', label: 'Apply now' },
  { value: 'SUBSCRIBE', label: 'Subscribe' },
  { value: 'DOWNLOAD', label: 'Download' },
] as const;

export type AdsLeadButton = (typeof ADS_LEAD_BUTTONS)[number]['value'];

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
