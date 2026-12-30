import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const { swr } = vi.hoisted(() => ({ swr: vi.fn() }));
vi.mock('swr', () => ({ default: swr }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('../../hooks/use-client-scope', async () => ({
  useClientScopeKey: () => 'c1',
  ClientScopeContext: (await import('react')).createContext(null),
}));

import { AgencyNotifyCard } from './agency-notify-card';
import { SavedLine } from './saved-line';
import { WhatsAppGrowthTools } from './whatsapp-growth-tools';
import { WhatsAppPanel } from './whatsapp-panel';

const saved = { readAt: '2026-12-29T06:00:00.000Z', refreshing: false, notice: null };
/** The SWR options of the hook that reads this path. */
const optionsOf = (path: string) =>
  swr.mock.calls.find(([key]) => String(key).startsWith(path))![2] as {
    revalidateOnFocus: boolean;
    revalidateOnReconnect?: boolean;
    refreshInterval: (data: unknown) => number;
  };

beforeEach(() => {
  swr.mockReset().mockReturnValue({ data: undefined, isLoading: true, mutate: vi.fn() });
});

it('looks again until "being asked again" is over: health, totals and the agency card', () => {
  renderToStaticMarkup(createElement(WhatsAppGrowthTools));
  renderToStaticMarkup(createElement(AgencyNotifyCard));
  for (const path of ['settings', 'stats', 'agency-notify']) {
    const { refreshInterval, revalidateOnFocus } = optionsOf(`/api/social/whatsapp/${path}`);
    expect(refreshInterval({ saved: { ...saved, refreshing: true } })).toBe(5000);
    expect(refreshInterval({ saved })).toBe(0);
    expect(refreshInterval({ status: 'ERROR' })).toBe(0);
    expect(refreshInterval(undefined)).toBe(0);
    expect(revalidateOnFocus).toBe(false);
  }
  const agency = optionsOf('/api/social/whatsapp/agency-notify');
  expect(agency.revalidateOnReconnect).toBe(false);
});

it('says in red that the token is dead, and other notes in grey', () => {
  const line = (info: object) =>
    renderToStaticMarkup(
      createElement(SavedLine, { saved: { ...saved, ...info }, onRefresh: async () => {} })
    );
  const dead = line({ notice: 'The WhatsApp token is expired or revoked.', tokenDead: true });
  expect(dead).toMatch(/role="alert" class="[^"]*text-danger[^"]*">The WhatsApp token is expired/);
  expect(line({ notice: 'These are the newest numbers.' })).not.toContain('text-danger');
});

it('keeps the page, and what is typed on it, when only a later look fails', () => {
  const number = { displayPhoneNumber: '+91 1', verifiedName: 'Shop', status: 'CONNECTED' };
  const data = {
    configured: true,
    number: { ...number, qualityRating: 'GREEN' },
    templates: [],
    templatesAvailable: true,
    saved,
  };
  const page = (answer: object) => {
    swr.mockImplementation((key: unknown) => ({
      isLoading: false,
      mutate: vi.fn(),
      ...(String(key) === '/api/social/whatsapp,c1' ? answer : {}),
    }));
    return renderToStaticMarkup(createElement(WhatsAppPanel));
  };
  const error = new Error('Meta says no');
  expect(page({ data: undefined, error })).toContain('text-danger');
  const later = page({ data, error });
  expect(later).toContain('Meta says no');
  expect(later).toContain('Send on WhatsApp');
});
