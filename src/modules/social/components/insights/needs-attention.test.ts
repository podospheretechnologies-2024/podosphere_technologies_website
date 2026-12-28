import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientInsights } from '../../types/insights';

const useInsights = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/use-insights', () => ({ useInsights }));
vi.mock('./source-link-button', () => ({ SourceLinkButton: () => null }));

import { NeedsAttention } from './needs-attention';

const client = (id: number, failed: boolean, broken = false) => {
  const ok = { state: 'ok', reason: null, lastSyncedAt: null };
  return {
    id: `c${id}`,
    name: `Client ${id}`,
    clientType: null,
    metaAds: ok,
    googleAds: ok,
    social: broken ? { ...ok, state: 'error' } : ok,
    shopify: ok,
    website: ok,
    blogs: ok,
    failedPosts: failed
      ? {
          count: 1,
          lastDay: '2026-12-27',
          lastChannels: [{ provider: 'instagram', name: 'Shop', mayBeLive: false }],
        }
      : null,
  } as unknown as ClientInsights;
};
const footer = (failed: number, broken: number) => {
  const clients = [
    ...Array.from({ length: failed }, (_, i) => client(i, true)),
    ...Array.from({ length: broken }, (_, i) => client(100 + i, false, true)),
  ];
  useInsights.mockReturnValue({ data: { clients, googleAdsConnected: true } });
  const out = renderToStaticMarkup(createElement(NeedsAttention));
  return out.slice(out.indexOf('</ul>'));
};
const text = (html: string) => html.replace(/<[^>]+>/g, '');

it('sends you to the page that shows what did not fit', () => {
  const both = footer(8, 1);
  expect(text(both)).toBe(
    'And 2 more clients with failed posts in the Calendar.And 1 more on the Insights page.'
  );
  expect(both).toContain('href="/dashboard/social/calendar"');
  expect(text(footer(7, 0))).toBe('And 1 more client with failed posts in the Calendar.');
  expect(text(footer(1, 7))).toBe('And 2 more on the Insights page.');
  expect(text(footer(3, 3))).toBe('');
});
