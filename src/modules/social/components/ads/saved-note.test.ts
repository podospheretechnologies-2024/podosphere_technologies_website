import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdsEntityHistory } from '../../types/ads';

const { history } = vi.hoisted(() => ({ history: { data: undefined as unknown } }));
vi.mock('../../hooks/use-ads', () => ({
  useAdsEntityHistory: () => ({ data: history.data, refresh: async () => {} }),
}));
import { savedNoteProps } from '../../hooks/use-saved';
import { AdsDetailPanel } from './ads-detail-panel';
import { SavedNote } from './saved-note';

const note = (props: Partial<Parameters<typeof SavedNote>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(SavedNote, {
      readAt: new Date(Date.now() - 12.5 * 60_000).toISOString(),
      refreshing: false,
      notice: null,
      onRefresh: () => {},
      ...props,
    })
  );

describe('SavedNote', () => {
  it('says how old the numbers are, with the exact time for a mouse and a screen reader', () => {
    const html = note();
    expect(html).toContain('Updated 12 min ago');
    expect(html).toMatch(/title="[^"]*20\d\d/);
    expect(html).toMatch(/sr-only"> \([^<]*20\d\d/);
    expect(html).toContain('Refresh</button>');
    expect(html).toContain('aria-disabled="false"');
    expect(html).toMatch(/role="status"[^>]*><\/p>/);
  });

  it('keeps the button in place while it reads, so the keyboard does not lose it', () => {
    for (const html of [note({ refreshing: true }), note({ isRefreshing: true })]) {
      expect(html).toContain('aria-disabled="true"');
      expect(html).not.toContain(' disabled=""');
      expect(html).toContain('Reading…');
      expect(html).toContain('New numbers are being read.');
    }
  });

  it('shows the notice, or first why the refresh did not work', () => {
    expect(note({ notice: 'Asked again in 3 minutes.' })).toContain('>Asked again in 3 minutes.<');
    const html = note({ notice: 'Asked again in 3 minutes.', error: 'No connection.' });
    expect(html).toContain('Could not read new numbers. No connection.');
    expect(html).not.toContain('Asked again');
  });

  it('has no button where nothing can be refreshed, and never a made-up time', () => {
    const html = note({ readAt: null, onRefresh: undefined });
    expect(html).toContain('Not read yet');
    expect(html).not.toMatch(/<button|<time/);
  });

  it('takes an error into the line only when there are numbers beside it', () => {
    const base = { isRefreshing: false, refreshError: null, refresh: async () => {} };
    const data = { readAt: null, refreshing: false, notice: null };
    const error = new Error('Gone.');
    expect(savedNoteProps({ ...base, data, error }).error).toBe('Gone.');
    expect(savedNoteProps({ ...base, data: undefined, error }).error).toBeNull();
    expect(savedNoteProps({ ...base, data, error, refreshError: 'No.' }).error).toBe('No.');
  });
});

describe('side panel of an ad', () => {
  const panel = (reach: number | null, notSaved = false) => {
    history.data = {
      kind: 'campaign',
      id: '1',
      readAt: '2026-12-26T06:30:00.000Z',
      refreshing: false,
      notice: null,
      totals: {
        spend: 10,
        impressions: 20,
        reach,
        clicks: 3,
        ctr: 15,
        cpc: 3.33,
        leads: 1,
        costPerLead: 10,
      },
      history: [],
      notSaved,
    } satisfies AdsEntityHistory;
    return renderToStaticMarkup(
      createElement(AdsDetailPanel, {
        selection: { kind: 'lead', lead: { fields: [] } as never },
        currency: 'INR',
        accountId: 'act_1',
        date: { mode: 'preset', datePreset: 'last_7d' },
        relatedLeads: [],
        onClose: () => {},
        ...({
          selection: {
            kind: 'adset',
            adset: {
              id: '1',
              name: 'Set',
              status: 'ACTIVE',
              campaignName: 'C',
              targeting: {
                ageMin: null,
                ageMax: null,
                locations: [],
                interests: [],
                behaviors: [],
              },
              spend: 10,
              leads: 1,
              costPerLead: 10,
            },
          },
        } as object),
      })
    );
  };
  const reachOf = (html: string) => html.match(/>Reach<\/p><p[^>]*>([^<]*)</)?.[1];

  it('shows a dash for a reach that is not known, never 0', () => {
    expect(reachOf(panel(null))).toBe('—');
    expect(reachOf(panel(0))).toBe('0');
    expect(panel(null)).toContain('Updated ');
  });

  it('shows no number at all for dates of which nothing is saved', () => {
    const numbers = (html: string) => html.match(/tabular-nums">[^<]*\d/g)?.length ?? 0;
    expect(numbers(panel(null))).toBeGreaterThan(5);
    expect(panel(null, true)).toContain('The numbers of these dates are not saved yet.');
    // Only the cost per lead that this test gives the ad set and its history.
    expect(numbers(panel(null, true))).toBe(3);
  });
});
