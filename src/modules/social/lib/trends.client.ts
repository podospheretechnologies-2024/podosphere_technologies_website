import { apiFetch } from '@/shared/lib/fetcher';
import { TRENDS_API_ROUTE, type TrendKind, type TrendRegion } from '../config/trends';
import type { TrendFeedItem } from '../types/trend';
import type { OwnVersion } from '../types/trend-reels';

export const TREND_FEEDS_API_ROUTE = `${TRENDS_API_ROUTE}/feeds`;

/** The client is named in the address, so it is the one on screen in every open tab. */
export function trendsUrl(clientId: string, { path = '', older = false } = {}): string {
  const query = new URLSearchParams({ client: clientId, ...(older ? { older: '1' } : {}) });
  return `${TRENDS_API_ROUTE}${path}?${query}`;
}

function send<T>(url: string, method: 'POST' | 'PATCH' | 'PUT', body: unknown): Promise<T> {
  return apiFetch<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface AddTrendInput {
  title: string;
  link: string;
  /** 'YYYY-MM-DD' */
  date: string;
  kind: TrendKind;
  region: TrendRegion;
  note: string;
}

export function addTrend(clientId: string, input: AddTrendInput): Promise<void> {
  return send(trendsUrl(clientId), 'POST', input);
}

export function setTrendDismissed(clientId: string, id: string, dismissed: boolean): Promise<void> {
  return send(trendsUrl(clientId, { path: `/${id}` }), 'PATCH', { dismissed });
}

export function suggestTrendIdeas(clientId: string): Promise<void> {
  return send(trendsUrl(clientId, { path: '/ideas' }), 'POST', {});
}

export interface TrendDraftInput {
  itemId: string;
  ideaId: string | null;
  content: string;
  integrationIds: string[];
  /** ISO time. */
  date: string;
}

export function makeTrendDraft(
  clientId: string,
  input: TrendDraftInput
): Promise<{ group: string }> {
  return send(trendsUrl(clientId, { path: '/drafts' }), 'POST', input);
}

export function addTrendFeed(input: {
  name: string;
  url: string;
  region: TrendRegion;
}): Promise<TrendFeedItem[]> {
  return send(TREND_FEEDS_API_ROUTE, 'POST', input);
}

export function removeTrendFeed(id: string): Promise<void> {
  return apiFetch(`${TREND_FEEDS_API_ROUTE}/${id}`, { method: 'DELETE' });
}

export function addTrendAccount(
  clientId: string,
  username: string
): Promise<{ note: string | null }> {
  return send(trendsUrl(clientId, { path: '/accounts' }), 'POST', { username });
}

export function removeTrendAccount(clientId: string, id: string): Promise<void> {
  return apiFetch(trendsUrl(clientId, { path: `/accounts/${id}` }), { method: 'DELETE' });
}

export function makeOwnVersion(
  clientId: string,
  input: { accountId: string; reelId: string; ai: boolean }
): Promise<OwnVersion> {
  return send(trendsUrl(clientId, { path: '/reels/version' }), 'POST', input);
}

export function setYouTubeTopic(clientId: string, topic: string): Promise<{ note: string | null }> {
  return send(trendsUrl(clientId, { path: '/youtube' }), 'PUT', { topic });
}

/** "27 Dec, 7:00 am" */
export function trendTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "27 Dec 2026" */
export function trendDateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** "12.4K", "3.1L": short, the way people in India read big numbers. */
export function shortNumber(value: number): string {
  return new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(
    value
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
