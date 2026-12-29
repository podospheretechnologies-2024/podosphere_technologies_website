import { useState } from 'react';
import useSWR from 'swr';
import { apiFetch, fetcher } from '@/shared/lib/fetcher';
import type { AdsDatePreset, AdsLeadButton } from '../config/ads';
import type {
  AdAccountItem,
  AdsAudienceItem,
  AdsCatalogsResult,
  AdsChangeLogItem,
  AdsEntityHistory,
  AdsLeadFormPage,
  AdsOverview,
  AdsReportBreakdown,
  AdsReportLevel,
  AdsReportResult,
} from '../types/ads';
import { useClientScopeKey } from './use-client-scope';

export const ADS_ACCOUNTS_API_ROUTE = '/api/social/ads/accounts';

export type AdsOverviewDateInput =
  { mode: 'preset'; datePreset: AdsDatePreset } | { mode: 'range'; since: string; until: string };

export function useAdAccounts() {
  const scopeKey = useClientScopeKey();
  return useSWR<{
    configured: boolean;
    oauthConfigured?: boolean;
    accounts: AdAccountItem[];
  }>([ADS_ACCOUNTS_API_ROUTE, scopeKey], ([url]) => fetcher(url), {
    revalidateOnFocus: false,
  });
}

export async function startMetaAdsConnect(): Promise<void> {
  const res = await fetch(`${ADS_ACCOUNTS_API_ROUTE}/connect`);
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !body?.url) {
    throw new Error(body?.error ?? `Could not start Meta Ads connect (${res.status})`);
  }
  window.location.assign(body.url);
}

export async function fetchMetaAdsPending(): Promise<{
  accounts: {
    id: string;
    name: string;
    currency: string;
    accountStatus: number;
    businessName?: string | null;
  }[];
  customerId: string | null;
} | null> {
  const res = await fetch(`${ADS_ACCOUNTS_API_ROUTE}/pending`);
  const body = (await res.json().catch(() => null)) as {
    pending?: {
      accounts: {
        id: string;
        name: string;
        currency: string;
        accountStatus: number;
        businessName?: string | null;
      }[];
      customerId: string | null;
    } | null;
    error?: string;
  } | null;
  if (!res.ok) {
    throw new Error(body?.error ?? `Could not load pending ad accounts (${res.status})`);
  }
  return body?.pending ?? null;
}

export async function confirmMetaAdsConnect(accountIds: string[]): Promise<void> {
  const res = await fetch(`${ADS_ACCOUNTS_API_ROUTE}/connect/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountIds }),
  });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    throw new Error(body?.error ?? `Could not save ad accounts (${res.status})`);
  }
}

export async function disconnectMetaAdAccount(accountId: string): Promise<void> {
  const res = await fetch(`${ADS_ACCOUNTS_API_ROUTE}/${accountId}/token`, { method: 'DELETE' });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    throw new Error(body?.error ?? `Could not disconnect ad account (${res.status})`);
  }
}

function overviewKey(accountId: string | null, date: AdsOverviewDateInput) {
  if (!accountId) return null;
  if (date.mode === 'range') {
    return `${ADS_ACCOUNTS_API_ROUTE}/${accountId}?since=${date.since}&until=${date.until}`;
  }
  return `${ADS_ACCOUNTS_API_ROUTE}/${accountId}?datePreset=${date.datePreset}`;
}

function dateQueryString(date: AdsOverviewDateInput) {
  if (date.mode === 'range') {
    return `since=${encodeURIComponent(date.since)}&until=${encodeURIComponent(date.until)}`;
  }
  return `datePreset=${encodeURIComponent(date.datePreset)}`;
}

export function useAdsOverview(accountId: string | null, date: AdsOverviewDateInput) {
  const scopeKey = useClientScopeKey();
  const url = overviewKey(accountId, date);
  const swr = useSWR<AdsOverview>(url ? [url, scopeKey] : null, ([path]) => fetcher(path), {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  /** Reads from Meta again instead of the copy the server keeps for 15 minutes. */
  const refresh = async () => {
    if (!url) return;
    setIsRefreshing(true);
    try {
      await swr.mutate(fetcher<AdsOverview>(`${url}&fresh=1`), { revalidate: false });
    } catch {
      // Shown by a normal reload of the same numbers.
      await swr.mutate();
    } finally {
      setIsRefreshing(false);
    }
  };
  return { ...swr, isRefreshing, refresh };
}

export function useAdAudiences(accountId: string | null) {
  const scopeKey = useClientScopeKey();
  const url = accountId ? `${ADS_ACCOUNTS_API_ROUTE}/${accountId}/audiences` : null;
  return useSWR<{ audiences: AdsAudienceItem[] }>(
    url ? [url, scopeKey] : null,
    ([path]) => fetcher(path),
    { revalidateOnFocus: false }
  );
}

export function useAdCatalogs(accountId: string | null) {
  const scopeKey = useClientScopeKey();
  const url = accountId ? `${ADS_ACCOUNTS_API_ROUTE}/${accountId}/catalogs` : null;
  return useSWR<AdsCatalogsResult>(url ? [url, scopeKey] : null, ([path]) => fetcher(path), {
    revalidateOnFocus: false,
  });
}

export function useAdsReport(
  accountId: string | null,
  date: AdsOverviewDateInput,
  level: AdsReportLevel,
  breakdown: AdsReportBreakdown,
  compare: boolean
) {
  const scopeKey = useClientScopeKey();
  const url = accountId
    ? `${ADS_ACCOUNTS_API_ROUTE}/${accountId}/report?${dateQueryString(date)}&level=${level}&breakdown=${breakdown}&compare=${compare ? '1' : '0'}`
    : null;
  return useSWR<AdsReportResult>(url ? [url, scopeKey] : null, ([path]) => fetcher(path), {
    revalidateOnFocus: false,
  });
}

export async function setAdsEntityStatus(
  accountId: string,
  kind: 'ad' | 'campaign' | 'adset',
  ids: string[],
  status: 'ACTIVE' | 'PAUSED',
  confirm: true
) {
  const res = await fetch(`${ADS_ACCOUNTS_API_ROUTE}/${accountId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, ids, status, confirm }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    updated?: string[];
    failed?: { id: string; error: string }[];
  };
  if (!res.ok) {
    throw new Error(json.error ?? 'Could not update ad status');
  }
  return { updated: json.updated ?? [], failed: json.failed ?? [] };
}

export type AdsWriteKind = 'ad' | 'campaign' | 'adset';

/** Set it only behind a button that says what will change: the server refuses a call without it. */
export type Confirmed = { confirm: true };

function postAdsChange<T>(accountId: string, action: string, body: unknown): Promise<T> {
  return apiFetch<T>(`${ADS_ACCOUNTS_API_ROUTE}/${accountId}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const changeAdsBudget = (
  accountId: string,
  body: {
    kind: 'campaign' | 'adset';
    id: string;
    amount: number;
    expectedCurrent: number;
  } & Confirmed
) => postAdsChange<{ id: string; dailyBudget: number }>(accountId, 'budget', body);

export const renameAdsEntity = (
  accountId: string,
  body: { kind: AdsWriteKind; id: string; name: string } & Confirmed
) => postAdsChange<{ id: string; name: string }>(accountId, 'rename', body);

/** Send the same `requestId` again on a retry: Meta then makes one copy only. */
export const duplicateAdsEntity = (
  accountId: string,
  body: { kind: AdsWriteKind; id: string; requestId: string } & Confirmed
) => postAdsChange<{ id: string; note: string | null }>(accountId, 'duplicate', body);

export interface AdsLeadCampaignInput extends Confirmed {
  requestId: string;
  pageId: string;
  formId: string;
  name: string;
  dailyBudget: number;
  countries: string[];
  ageMin: number;
  ageMax: number;
  message: string;
  headline: string;
  mediaId: string;
  button: AdsLeadButton;
  notSpecialCategory: true;
}

export const createAdsLeadCampaign = (accountId: string, body: AdsLeadCampaignInput) =>
  postAdsChange<{ campaignId: string }>(accountId, 'lead-campaign', body);

/** `route` is the one of Meta or of Google Ads accounts. */
export function useAdsChangeLog(accountId: string, route = ADS_ACCOUNTS_API_ROUTE) {
  const scopeKey = useClientScopeKey();
  return useSWR<{ changes: AdsChangeLogItem[] }>(
    [`${route}/${accountId}/change-log`, scopeKey],
    ([path]) => fetcher(path)
  );
}

export function useAdsLeadForms(accountId: string) {
  const scopeKey = useClientScopeKey();
  return useSWR<{ pages: AdsLeadFormPage[] }>(
    [`${ADS_ACCOUNTS_API_ROUTE}/${accountId}/lead-forms`, scopeKey],
    ([path]) => fetcher(path),
    { revalidateOnFocus: false }
  );
}

export function useAdsEntityHistory(
  accountId: string | null,
  kind: 'ad' | 'campaign' | 'adset' | null,
  entityId: string | null,
  date: AdsOverviewDateInput
) {
  const scopeKey = useClientScopeKey();
  const url =
    accountId && kind && entityId
      ? `${ADS_ACCOUNTS_API_ROUTE}/${accountId}/entities/${entityId}?kind=${kind}&${dateQueryString(date)}`
      : null;
  return useSWR<AdsEntityHistory>(url ? [url, scopeKey] : null, ([path]) => fetcher(path), {
    revalidateOnFocus: false,
  });
}
