import { apiFetch } from '@/shared/lib/fetcher';
import { CAMPAIGN_THEMES_API_ROUTE, type CampaignGoal } from '../config/campaign-themes';
import type {
  CampaignMonth,
  CampaignThemeItem,
  CampaignThemeOption,
  CampaignThemesResponse,
  CampaignWeekOutlook,
} from '../types/campaign-theme';

/** The client is named in the address, so it is the one on screen in every open tab. */
export function campaignThemesUrl(clientId: string, id?: string): string {
  return `${CAMPAIGN_THEMES_API_ROUTE}${id ? `/${id}` : ''}?client=${encodeURIComponent(clientId)}`;
}

export function suggestCampaignThemes(
  clientId: string,
  body: { month: string; goal: CampaignGoal; focus: string; launchDate: string | null }
): Promise<CampaignThemesResponse> {
  return apiFetch(campaignThemesUrl(clientId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export type CampaignThemeAction =
  ({ action: 'save' } & CampaignThemeOption) | { action: 'draft' } | { action: 'end' };

export function changeCampaignTheme(
  clientId: string,
  id: string,
  body: CampaignThemeAction
): Promise<CampaignThemesResponse> {
  return apiFetch(campaignThemesUrl(clientId, id), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** "January 2027" */
export function campaignMonthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "4 to 10 Jan", "29 to 31 Mar" or "27 Dec" */
export function campaignWeekLabel({ from, to }: Pick<CampaignWeekOutlook, 'from' | 'to'>): string {
  const last = new Date(`${to}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  return from === to ? last : `${Number(from.slice(8))} to ${last}`;
}

/** What "Draft the month" would do, or null when nothing is left to fill. */
export function campaignOutlook(weeks: readonly CampaignWeekOutlook[]): string | null {
  const open = weeks.filter((week) => week.max > 0);
  if (open.length === 0) return null;
  const sum = (key: 'min' | 'max') => open.reduce((total, week) => total + week[key], 0);
  const [min, max] = [sum('min'), sum('max')];
  const drafts = min === max ? plural(max, 'draft') : `${min} to ${max} drafts`;
  return `${plural(open.length, 'week')} to fill, about ${drafts}`;
}

/** "Drafting week 2 of 4", then "14 drafts ready to check". */
export function campaignProgress({
  drafting,
  draftsToCheck,
}: Pick<CampaignThemeItem, 'drafting' | 'draftsToCheck'>): string {
  const ready = `${plural(draftsToCheck, 'draft')} ready to check`;
  switch (drafting.status) {
    case 'RUNNING':
      return `Drafting week ${Math.min(drafting.weeksDone + 1, drafting.weeks)} of ${drafting.weeks}`;
    case 'STOPPED':
      return draftsToCheck > 0 ? `Drafting stopped, ${ready}` : 'Drafting stopped';
    case 'DONE':
      return draftsToCheck > 0 ? ready : 'No drafts left to check';
    case 'NONE':
      return draftsToCheck > 0 ? ready : 'Not drafted yet';
  }
}

/** The month in use, else the first one with most of its weeks still open. */
export function defaultCampaignMonth(months: readonly CampaignMonth[]): string {
  const month =
    months.find((item) => item.theme?.status === 'ACTIVE') ??
    months.find((item) => item.theme) ??
    months.find((item) => item.weeks.length >= 3) ??
    months[0];
  return month.month;
}
