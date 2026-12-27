import { describe, expect, it } from 'vitest';
import type { ClientInsights, InsightSourceKey, SourceState } from '../types/insights';
import { attentionItems } from './insights';

function client(
  id: string,
  states: Partial<Record<InsightSourceKey, SourceState>>,
  clientType: string | null = null
): ClientInsights {
  const source = (key: InsightSourceKey) => ({ state: states[key] ?? 'ok', reason: `${key} reason`, lastSyncedAt: null });
  return {
    id,
    name: id.toUpperCase(),
    clientType,
    metaAds: source('metaAds'),
    googleAds: source('googleAds'),
    social: source('social'),
    shopify: source('shopify'),
    website: source('website'),
    blogs: source('blogs'),
  } as unknown as ClientInsights;
}

const ig = { provider: 'instagram', name: 'Shop', mayBeLive: false };

describe('attentionItems', () => {
  it('puts broken sources first and groups what is missing per client', () => {
    const items = attentionItems({
      googleAdsConnected: true,
      clients: [
        client('a', { metaAds: 'not_connected', website: 'not_connected' }),
        client('b', { shopify: 'error' }),
      ],
    });
    expect(items.map((i) => i.id)).toEqual(['b:shopify', 'a:missing']);
    expect(items[0].detail).toBe('shopify reason');
    expect(items[1].detail).toBe('Not connected yet: Meta Ads, Website traffic.');
    expect(items[1].clientId).toBe('a');
  });

  it('puts failed posts first, with the day to open', () => {
    const items = attentionItems({
      googleAdsConnected: true,
      clients: [
        client('a', { shopify: 'error' }),
        { ...client('b', {}), failedPosts: { count: 1, lastDay: '2026-12-27', lastChannels: [ig] } },
        { ...client('c', {}), failedPosts: { count: 3, lastDay: '2026-12-26', lastChannels: [ig, { ...ig, provider: 'facebook' }] } },
      ],
    });
    expect(items.map((i) => i.title)).toEqual(['B: 1 post failed', 'C: 3 posts failed', 'A: Shopify']);
    expect(items[0]).toMatchObject({
      tone: 'bad',
      detail: 'Not published on Instagram (Shop), planned for 27 Dec 2026. The calendar shows why.',
      clientId: 'b',
      link: { href: '/dashboard/social/calendar?day=2026-12-27' },
    });
    expect(items[1].detail).toBe(
      'The newest one was not published on Instagram (Shop), Facebook (Shop), planned for 26 Dec 2026. The calendar shows why.'
    );
  });

  it('does not call a post unpublished on a channel where it may be live', () => {
    const detail = (lastChannels: NonNullable<ClientInsights['failedPosts']>['lastChannels']) =>
      attentionItems({
        googleAdsConnected: true,
        clients: [{ ...client('a', {}), failedPosts: { count: 1, lastDay: '2026-12-27', lastChannels } }],
      })[0].detail;
    const unsure = { provider: 'facebook', name: 'Page', mayBeLive: true };
    expect(detail([unsure])).toBe(
      'It may already be live on Facebook (Page), planned for 27 Dec 2026. Check there before you post it again.'
    );
    expect(detail([ig, unsure])).toBe(
      'Not published on Instagram (Shop), planned for 27 Dec 2026. It may already be live on Facebook (Page), so check there before you post it again.'
    );
  });

  it('mentions a missing Google Ads login once for the workspace', () => {
    const items = attentionItems({
      googleAdsConnected: false,
      clients: [client('a', { googleAds: 'not_connected' }), client('b', { googleAds: 'not_connected' })],
    });
    expect(items.map((i) => i.id)).toEqual(['google-ads']);
    expect(items[0].clientId).toBeNull();
  });

  it('does not ask a website client for a store, nor a member for ads', () => {
    expect(
      attentionItems({
        googleAdsConnected: null,
        clients: [client('a', { shopify: 'not_connected', metaAds: 'hidden', googleAds: 'hidden', blogs: 'no_data' }, 'website')],
      })
    ).toEqual([]);
  });
});
