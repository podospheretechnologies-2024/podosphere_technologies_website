import { dayLabel } from '@/shared/lib/day-label';
import { SOCIAL_BASE_PATH } from '../config/navigation';
import type { ClientInsights, InsightSourceKey, InsightsResponse } from '../types/insights';
import { providerLabel } from './portal-calendar';

type FailedPosts = NonNullable<ClientInsights['failedPosts']>;

/** Shown in place of ad numbers to a member without the right on the client. */
export const ADS_HIDDEN = 'Ad numbers need the “View ads” right on this client. Ask an admin.';

/** The six sources, in page order. */
export const INSIGHT_SOURCES: { key: InsightSourceKey; label: string }[] = [
  { key: 'metaAds', label: 'Meta Ads' },
  { key: 'googleAds', label: 'Google Ads' },
  { key: 'social', label: 'Instagram & Facebook' },
  { key: 'shopify', label: 'Shopify' },
  { key: 'website', label: 'Website traffic' },
  { key: 'blogs', label: 'Blogs' },
];

export function sourceLabel(key: InsightSourceKey): string {
  return INSIGHT_SOURCES.find((s) => s.key === key)?.label ?? key;
}

export interface SourceLink {
  label: string;
  href: string;
  /** Only owners and admins can finish this step (connecting logins, linking accounts). */
  adminOnly?: boolean;
}

const GROWTH = `${SOCIAL_BASE_PATH}/growth`;

/** Page with the full detail of a source. */
export const SOURCE_DETAILS: Record<InsightSourceKey, SourceLink> = {
  metaAds: { label: 'Open Meta Ads', href: `${SOCIAL_BASE_PATH}/ads?platform=meta` },
  googleAds: { label: 'Open Google Ads', href: `${SOCIAL_BASE_PATH}/ads?platform=google` },
  social: { label: 'Open Instagram & Facebook', href: `${SOCIAL_BASE_PATH}/analytics` },
  shopify: { label: 'Open Shopify sales', href: `${GROWTH}?tab=performance` },
  website: { label: 'Open website traffic', href: `${GROWTH}?tab=website` },
  blogs: { label: 'Open Blogs', href: `${GROWTH}?tab=blogs` },
};

/** Where to connect or repair a source. */
export function sourceFix(key: InsightSourceKey, state: string): SourceLink {
  const broken = state === 'error';
  switch (key) {
    case 'metaAds':
      return broken
        ? { label: 'Reconnect Meta Ads', href: `${SOCIAL_BASE_PATH}/ads?platform=meta`, adminOnly: true }
        : // Ad accounts are given to a client on the Clients page.
          { label: 'Link ad account', href: `${SOCIAL_BASE_PATH}/clients`, adminOnly: true };
    case 'googleAds':
      return {
        label: broken ? 'Check Google Ads' : 'Connect Google Ads',
        href: `${SOCIAL_BASE_PATH}/ads?platform=google`,
        adminOnly: true,
      };
    case 'social':
      return {
        label: broken ? 'Reconnect accounts' : 'Connect accounts',
        href: `${SOCIAL_BASE_PATH}/channels`,
        adminOnly: true,
      };
    case 'shopify':
      return { label: broken ? 'Reconnect Shopify' : 'Connect Shopify', href: `${GROWTH}?tab=settings` };
    case 'website':
      return { label: broken ? 'Check Google Analytics' : 'Link Google Analytics', href: `${GROWTH}?tab=settings` };
    case 'blogs':
      return SOURCE_DETAILS.blogs;
  }
}

/** A website or lead client has no store, so a missing Shopify link is not a gap. */
export function isSourceExpected(client: Pick<ClientInsights, 'clientType'>, key: InsightSourceKey): boolean {
  return !(key === 'shopify' && (client.clientType === 'website' || client.clientType === 'leads'));
}

export interface AttentionItem {
  id: string;
  /** The Insights page shows sources only; failed posts are in the calendar. */
  about: 'posts' | 'source';
  tone: 'bad' | 'warn';
  title: string;
  detail: string;
  /** Client to switch to before opening the link; null for a workspace-wide step. */
  clientId: string | null;
  link: SourceLink;
}

/** Names the channels: on the others the post is live. */
function failedDetail({ count, lastDay, lastChannels }: FailedPosts): string {
  const names = (mayBeLive: boolean) =>
    lastChannels
      .filter((channel) => channel.mayBeLive === mayBeLive)
      .map(({ provider, name }) => `${providerLabel(provider)} (${name})`)
      .join(', ');
  const [failed, unsure] = [names(false), names(true)];
  const day = `planned for ${dayLabel(lastDay)}`;
  const it = count === 1 ? 'It' : 'The newest one';
  if (!failed) {
    return `${it} may already be live on ${unsure}, ${day}. Check there before you post it again.`;
  }
  const start = count === 1 ? 'Not published' : 'The newest one was not published';
  return `${start} on ${failed}, ${day}. ${
    unsure
      ? `It may already be live on ${unsure}, so check there before you post it again.`
      : 'The calendar shows why.'
  }`;
}

/**
 * Home's "Needs attention": failed posts first, then every broken source, then one line per client for what is not
 * connected yet. A Google Ads login missing for the whole workspace is said once, not per client.
 */
export function attentionItems(data: Pick<InsightsResponse, 'clients' | 'googleAdsConnected'>): AttentionItem[] {
  const failed: AttentionItem[] = [];
  const broken: AttentionItem[] = [];
  const missing: AttentionItem[] = [];

  for (const client of data.clients) {
    if (client.failedPosts) {
      const { count, lastDay } = client.failedPosts;
      failed.push({
        id: `${client.id}:failed-posts`,
        about: 'posts',
        tone: 'bad',
        title: `${client.name}: ${count} post${count === 1 ? '' : 's'} failed`,
        detail: failedDetail(client.failedPosts),
        clientId: client.id,
        link: { label: 'Open Calendar', href: `${SOCIAL_BASE_PATH}/calendar?day=${lastDay}` },
      });
    }
    const gaps: InsightSourceKey[] = [];
    for (const { key, label } of INSIGHT_SOURCES) {
      const source = client[key];
      if (source.state === 'error') {
        broken.push({
          id: `${client.id}:${key}`,
          about: 'source',
          tone: 'bad',
          title: `${client.name}: ${label}`,
          detail: source.reason ?? 'The last sync failed.',
          clientId: client.id,
          link: sourceFix(key, 'error'),
        });
      } else if (
        source.state === 'not_connected' &&
        isSourceExpected(client, key) &&
        !(key === 'googleAds' && data.googleAdsConnected === false)
      ) {
        gaps.push(key);
      }
    }
    if (gaps.length > 0) {
      missing.push({
        id: `${client.id}:missing`,
        about: 'source',
        tone: 'warn',
        title: client.name,
        detail: `Not connected yet: ${gaps.map(sourceLabel).join(', ')}.`,
        clientId: client.id,
        link: sourceFix(gaps[0], 'not_connected'),
      });
    }
  }

  if (data.googleAdsConnected === false && data.clients.length > 0) {
    missing.unshift({
      id: 'google-ads',
      about: 'source',
      tone: 'warn',
      title: 'Google Ads',
      detail: 'Not connected yet, so no client shows Google Ads numbers.',
      clientId: null,
      link: sourceFix('googleAds', 'not_connected'),
    });
  }

  return [...failed, ...broken, ...missing];
}
