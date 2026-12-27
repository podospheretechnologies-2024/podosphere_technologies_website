import 'server-only';
import { lastDays } from '@/shared/lib/metric-window';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { adsPresetDays } from '../../config/ads';
import type { AdsOverviewDateQuery } from './ads.schema';

/** First and last day (YYYY-MM-DD) of an Ads page request: "30 days" is the same 30 days as on Home. */
export async function adsRange(
  organizationId: string,
  date: AdsOverviewDateQuery
): Promise<{ since: string; until: string }> {
  if (date.mode === 'range') return { since: date.since, until: date.until };
  const window = lastDays(adsPresetDays(date.datePreset), await orgTimeZone(organizationId));
  return { since: window.fromDay, until: window.toDay };
}
