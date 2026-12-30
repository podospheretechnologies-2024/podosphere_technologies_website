import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/lib/fetcher';

/** A page whose first read failed: `isValidating` is true each time it tries again by itself. */
const saved = vi.hoisted(() => ({
  data: undefined,
  error: null as Error | null,
  isValidating: false,
  isRefreshing: false,
  refreshError: null,
  mutate: async () => {},
  refresh: async () => {},
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('../../hooks/use-ads', () => ({
  useAdAccounts: () => ({ data: { accounts: [{ id: 'act_1', name: 'Shop' }] } }),
  useAdsOverview: () => saved,
}));
vi.mock('../../hooks/use-google-ads', () => ({
  useGoogleAdsStatus: () => ({
    data: { connection: { connected: true }, accounts: [{ id: '1', name: 'Shop' }] },
  }),
  useGoogleAdsOverview: () => saved,
  useGoogleAdsReport: () => saved,
}));
vi.mock('../../hooks/use-client-rights', () => ({ useCanViewAds: () => true }));
vi.mock('../growth/ad-advice-card', () => ({ AdAdviceCard: () => null }));
vi.mock('../shell/workspace-role-context', () => ({
  useWorkspaceRole: () => ({ canManageCampaigns: false }),
}));
import { AdsDashboard } from './ads-dashboard';
import { GoogleAdsPanel } from './google-ads-panel';
import { GoogleAdsReportTab } from './google-ads-reports';

const date = { mode: 'preset', datePreset: 'last_7d' } as const;
const PAGES = {
  'Meta dashboard': () => createElement(AdsDashboard),
  'Google overview': () => createElement(GoogleAdsPanel),
  'Google table': () =>
    createElement(GoogleAdsReportTab, {
      tab: 'keywords',
      accountId: '1',
      date,
      currency: 'INR',
      campaigns: [],
    }),
};

describe('a first read that failed', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { location: { search: '' } });
    saved.error = new ApiError(429, 'Google is being asked right now.');
    saved.isValidating = false;
  });

  it.each(Object.entries(PAGES))('%s stays the same while it tries again', (_name, page) => {
    const html = renderToStaticMarkup(page());
    saved.isValidating = true;
    expect(renderToStaticMarkup(page())).toBe(html);
    // The alert has the text only: a button in it would be read out as well.
    expect(html).toMatch(/<p role="alert"[^>]*>Google is being asked right now\.<\/p>/);
    expect(html).toMatch(/<button[^>]*aria-disabled="false"[^>]*>Try again<\/button>/);
  });
});
