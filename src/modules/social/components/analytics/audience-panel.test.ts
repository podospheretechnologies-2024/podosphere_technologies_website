import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { swr } = vi.hoisted(() => ({ swr: vi.fn() }));
vi.mock('swr', () => ({ default: swr }));
vi.mock('../../hooks/use-client-scope', () => ({
  useClientScope: () => ({ scopeKey: 'c1', selectedClientId: 'c1', clients: [] }),
  useClientScopeKey: () => 'c1',
}));

import { AudiencePanel } from './audience-panel';

const page = () => renderToStaticMarkup(createElement(AudiencePanel));

describe('AudiencePanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says why the numbers are missing when the server answers with an error', () => {
    swr.mockReturnValue({ data: undefined, error: new Error('Database is busy'), mutate: vi.fn() });
    expect(page()).toContain('Failed to load audience data: Database is busy');
  });

  it('asks for the numbers with a fetcher that throws on an error answer', async () => {
    swr.mockReturnValue({ data: undefined, error: undefined, mutate: vi.fn() });
    page();
    const [key, load] = swr.mock.calls[0]!;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"Broken"}', { status: 500 }))
    );
    await expect(load(key)).rejects.toThrow('Broken');
    vi.unstubAllGlobals();
  });

  const instagram = (channel: object) => {
    const data = { integrations: [channel], competitors: [] };
    swr.mockReturnValue({ data, error: undefined, mutate: vi.fn() });
    return page();
  };
  const shop = { id: 'ig', name: 'Shop', providerIdentifier: 'instagram' };

  it('says that a first check runs, and looks again until it is done', () => {
    const access = {
      tokenValid: true,
      missing: [],
      lastInsightError: '(#10) No permission',
      lastInsightSuccessAt: null,
      reason: 'checking',
    };
    const html = instagram({ ...shop, demographics: null, access });
    expect(html).toContain('Meta is being asked which permissions this account has.');
    expect(html).not.toMatch(/missing|No permission|Reconnect/i);
    const { refreshInterval } = swr.mock.calls[0]![2];
    expect(refreshInterval({ integrations: [{ ...shop, access }] })).toBe(5000);
    expect(refreshInterval({ integrations: [{ ...shop, access: null }] })).toBe(0);
    expect(refreshInterval(undefined)).toBe(0);
  });

  it('tells what to do when the insights permission is missing', () => {
    const html = instagram({
      ...shop,
      demographics: null,
      access: {
        tokenValid: true,
        missing: ['instagram_manage_insights'],
        lastInsightError: '(#10) No permission',
        lastInsightSuccessAt: null,
        reason: 'permission',
      },
    });
    expect(html).toContain(
      'Instagram insights permission is missing. Reconnect this account and approve every permission.'
    );
    expect(html).toContain('Not approved: instagram_manage_insights');
    // Only admins can reconnect a channel.
    expect(html).not.toContain('Check again');
  });

  it('writes the numbers of the audience next to the bars', () => {
    const html = instagram({
      ...shop,
      access: null,
      demographics: {
        follower: {
          month: '2026-12-01',
          age: [],
          gender: [],
          ageGender: [
            { key: '25-34|F', value: 300 },
            { key: '25-34|M', value: 100 },
          ],
          city: [{ key: 'Jaipur, Rajasthan', value: 90 }],
          country: [{ key: 'IN', value: 380 }],
        },
        engaged: null,
        last30Days: { 'reach.followers': 25, 'reach.non_followers': 75 },
      },
    });
    for (const text of [
      'December 2026',
      'Women 300 · Men 100',
      'Jaipur, Rajasthan',
      'India',
      'Non-followers',
      '75%',
    ])
      expect(html).toContain(text);
  });
});
