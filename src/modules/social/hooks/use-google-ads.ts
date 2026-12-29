import useSWR from 'swr';
import { apiFetch, fetcher } from '@/shared/lib/fetcher';
import type {
  GoogleAdsExcludeMatch,
  GoogleAdsOverview,
  GoogleAdsReport,
  GoogleAdsReportView,
  GoogleAdsStatusResponse,
} from '../types/google-ads';
import type { AdsOverviewDateInput, AdsWriteKind, Confirmed } from './use-ads';
import { useClientScopeKey } from './use-client-scope';

export const GOOGLE_ADS_API_ROUTE = '/api/social/ads/google';
export const GOOGLE_ADS_ACCOUNTS_API_ROUTE = `${GOOGLE_ADS_API_ROUTE}/accounts`;

export function useGoogleAdsStatus() {
  const scopeKey = useClientScopeKey();
  return useSWR<GoogleAdsStatusResponse>(
    [GOOGLE_ADS_API_ROUTE, scopeKey],
    ([url]) => fetcher(url),
    {
      revalidateOnFocus: false,
    }
  );
}

function dateQuery(date: AdsOverviewDateInput) {
  return date.mode === 'range'
    ? `since=${encodeURIComponent(date.since)}&until=${encodeURIComponent(date.until)}`
    : `datePreset=${encodeURIComponent(date.datePreset)}`;
}

export function useGoogleAdsOverview(accountId: string | null, date: AdsOverviewDateInput) {
  const scopeKey = useClientScopeKey();
  const url = accountId ? `${GOOGLE_ADS_API_ROUTE}/accounts/${accountId}?${dateQuery(date)}` : null;
  return useSWR<GoogleAdsOverview>(url ? [url, scopeKey] : null, ([path]) => fetcher(path), {
    revalidateOnFocus: false,
    // One read is five Google calls, and Google counts the failed ones as well.
    shouldRetryOnError: false,
  });
}

/** Google gives these as they are now, so other dates are not another read. */
const VIEWS_WITHOUT_DATES: GoogleAdsReportView[] = ['recommendations', 'leads'];

const reportsRoute = (accountId: string) => `${GOOGLE_ADS_ACCOUNTS_API_ROUTE}/${accountId}/report?`;

export const googleAdsReportUrl = (
  accountId: string,
  view: GoogleAdsReportView,
  date: AdsOverviewDateInput
) =>
  `${reportsRoute(accountId)}view=${view}${VIEWS_WITHOUT_DATES.includes(view) ? '' : `&${dateQuery(date)}`}`;

/** The SWR keys of every extra table of this account, whatever view and dates. */
export const isGoogleAdsReportOf = (accountId: string) => (key: unknown) =>
  Array.isArray(key) && String(key[0]).startsWith(reportsRoute(accountId));

/** One extra table. Not read again on focus or on a second look: Google counts every call. */
export function useGoogleAdsReport<V extends GoogleAdsReportView>(
  accountId: string,
  view: V,
  date: AdsOverviewDateInput
) {
  const scopeKey = useClientScopeKey();
  return useSWR<GoogleAdsReport<V>>(
    [googleAdsReportUrl(accountId, view, date), scopeKey],
    ([path]) => fetcher(path),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      shouldRetryOnError: false,
    }
  );
}

function postGoogleChange<T>(accountId: string, action: string, body: unknown): Promise<T> {
  return apiFetch<T>(`${GOOGLE_ADS_ACCOUNTS_API_ROUTE}/${accountId}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Google says ad group where the shared tables say ad set. */
export const setGoogleAdsStatus = (
  accountId: string,
  { kind, ...body }: { kind: AdsWriteKind; id: string; status: 'ACTIVE' | 'PAUSED' } & Confirmed
) =>
  postGoogleChange<{ id: string }>(accountId, 'status', {
    ...body,
    kind: kind === 'adset' ? 'ad_group' : kind,
  });

export const changeGoogleAdsBudget = (
  accountId: string,
  body: { id: string; amount: number; expectedCurrent: number } & Confirmed
) => postGoogleChange<{ id: string; dailyBudget: number }>(accountId, 'budget', body);

export const excludeGoogleAdsTerm = (
  accountId: string,
  body: {
    level: 'campaign' | 'ad_group';
    id: string;
    term: string;
    matchType: GoogleAdsExcludeMatch;
  } & Confirmed
) => postGoogleChange<{ id: string; term: string }>(accountId, 'exclude-term', body);

export async function startGoogleAdsConnect(): Promise<void> {
  const { url } = await apiFetch<{ url: string }>(`${GOOGLE_ADS_API_ROUTE}/connect`);
  window.location.assign(url);
}

export function syncGoogleAdsAccounts(): Promise<void> {
  return apiFetch<void>(`${GOOGLE_ADS_API_ROUTE}/sync`, { method: 'POST' });
}

export function disconnectGoogleAds(): Promise<void> {
  return apiFetch<void>(GOOGLE_ADS_API_ROUTE, { method: 'DELETE' });
}

export function assignGoogleAdsAccount(accountId: string, clientId: string | null): Promise<void> {
  return apiFetch<void>(`${GOOGLE_ADS_API_ROUTE}/accounts/${accountId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId }),
  });
}
