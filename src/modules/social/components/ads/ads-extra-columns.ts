import type { AdsExtraMetrics } from '../../types/ads';

const count = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/** ₹300 and ₹300.50, never ₹300.00. */
export function shortMoney(value: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

type Format = 'count' | 'money' | 'times' | 'seconds' | 'text';

/** Landing page views had a column of its own already. */
export type AdsExtraColumnId = Exclude<keyof AdsExtraMetrics, 'goalLabel' | 'landingPageViews'>;

export interface AdsExtraColumn {
  id: AdsExtraColumnId;
  label: string;
  category: 'Key metrics' | 'Supporting metrics';
  section: string;
  format: Format;
  levelHint?: string;
}

const column = (
  id: AdsExtraColumnId,
  label: string,
  section: string,
  format: Format,
  levelHint?: string
): AdsExtraColumn => ({
  id,
  label,
  category: section === 'Results by goal' ? 'Key metrics' : 'Supporting metrics',
  section,
  format,
  levelHint,
});

/** Columns that are off until someone ticks them. Used by the tables and the report. */
export const ADS_EXTRA_COLUMNS: AdsExtraColumn[] = [
  column('goalResults', 'Results by goal', 'Results by goal', 'count', "Meta's count for the goal"),
  column('costPerGoalResult', 'Cost per result by goal', 'Results by goal', 'money'),
  column('costPerLinkClick', 'Cost per link click', 'Clicks', 'money'),
  column('outboundClicks', 'Outbound clicks', 'Clicks', 'count'),
  column('purchases', 'Purchases', 'Sales and chats', 'count'),
  column('purchaseValue', 'Purchase value', 'Sales and chats', 'money'),
  column('roas', 'ROAS (purchase value per amount spent)', 'Sales and chats', 'times'),
  column('conversationsStarted', 'Messaging conversations started', 'Sales and chats', 'count'),
  column('thruPlays', 'ThruPlays', 'Video', 'count'),
  column('video25', 'Video plays to 25%', 'Video', 'count'),
  column('video50', 'Video plays to 50%', 'Video', 'count'),
  column('video75', 'Video plays to 75%', 'Video', 'count'),
  column('video100', 'Video plays to 100%', 'Video', 'count'),
  column('videoAverageSeconds', 'Average play time', 'Video', 'seconds'),
  column('qualityRanking', 'Quality ranking', 'Ad rankings', 'text', 'Ads only'),
  column('engagementRanking', 'Engagement ranking', 'Ad rankings', 'text', 'Ads only'),
  column('conversionRanking', 'Conversion ranking', 'Ad rankings', 'text', 'Ads only'),
];

/** What a table cell shows; a dash when Meta sent nothing. */
export function extraColumnText(
  item: AdsExtraColumn,
  extra: AdsExtraMetrics | null | undefined,
  currency: string
): string {
  const value = extra?.[item.id];
  if (value == null) return '—';
  if (typeof value === 'string') return value;
  if (item.format === 'money') return shortMoney(value, currency);
  if (item.format === 'times') return `${value.toFixed(2)}x`;
  if (item.format === 'seconds') return `${count.format(value)} s`;
  const text = count.format(value);
  return item.id === 'goalResults' && extra?.goalLabel ? `${text} ${extra.goalLabel}` : text;
}
