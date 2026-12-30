import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/shared/lib/redis', () => ({ redis: {} }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    APP_URL: 'https://app.example.com',
    META_APP_ID: 'app-id',
    META_APP_SECRET: 'app-secret',
    META_GRAPH_VERSION: 'v26.0',
  }),
}));
vi.mock('./meta-ads-oauth-state', () => ({
  metaAdsOAuthState: { save: async () => 'state-1' },
  metaAdsPendingStore: {},
}));

const { adsService } = await import('./ads.service');

describe('connect ad account', () => {
  it('asks Facebook for reading ads and nothing else', async () => {
    const url = new URL((await adsService.getConnectUrl('org')).url);
    expect(url.searchParams.get('scope')).toBe('ads_read');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://app.example.com/api/social/ads/accounts/callback'
    );
  });
});
