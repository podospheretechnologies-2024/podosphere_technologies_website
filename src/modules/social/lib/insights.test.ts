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
