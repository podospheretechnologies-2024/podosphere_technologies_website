import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { useSWR, mutate } = vi.hoisted(() => ({ useSWR: vi.fn(), mutate: vi.fn() }));
vi.mock('swr', () => ({ default: useSWR }));
import {
  useAdAudiences,
  useAdsEntityHistory,
  useAdsLeadForms,
  useAdsOverview,
  useAdsReport,
} from './use-ads';
import { useGoogleAdsOverview, useGoogleAdsReport } from './use-google-ads';

const week = { mode: 'preset', datePreset: 'last_7d' } as const;
const range = { mode: 'range', since: '2026-12-01', until: '2026-12-07' } as const;
const fetched = vi.fn();

/** Runs the hook once and gives what it returned. */
function use<T>(hook: () => T): T {
  let result!: T;
  renderToStaticMarkup(createElement(() => ((result = hook()), null)));
  return result;
}
const answer = (status: number, body: unknown) =>
  fetched.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  useSWR.mockReset().mockReturnValue({ data: undefined, mutate });
  // As SWR does: waits for the numbers and gives their error on.
  mutate.mockReset().mockImplementation(async (data?: Promise<unknown>) => data);
  fetched.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Refresh', () => {
  it.each([
    [() => useAdsOverview('act_1', week), '/accounts/act_1?datePreset=last_7d&fresh=1'],
    [() => useAdAudiences('act_1'), '/accounts/act_1/audiences?fresh=1'],
    [() => useAdsLeadForms('act_1'), '/accounts/act_1/lead-forms?fresh=1'],
    [
      () => useAdsReport('act_1', range, 'ad', 'age', false),
      '/report?since=2026-12-01&until=2026-12-07&level=ad&breakdown=age&compare=0&fresh=1',
    ],
    [
      () => useAdsEntityHistory('act_1', 'ad', '9', week),
      '/entities/9?kind=ad&datePreset=last_7d&fresh=1',
    ],
    [() => useGoogleAdsOverview('1', week), '/google/accounts/1?datePreset=last_7d&fresh=1'],
    [() => useGoogleAdsReport('1', 'devices', week), 'view=devices&datePreset=last_7d&fresh=1'],
  ])('asks the address of the page itself for new numbers (%#)', async (hook, url) => {
    answer(200, { readAt: 'now' });
    await use(hook as () => { refresh: () => Promise<void> }).refresh();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0]![0]).toContain(url);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]![1]).toEqual({ revalidate: false });
    await expect(mutate.mock.calls[0]![0]).resolves.toEqual({ readAt: 'now' });
  });

  it('leaves the numbers alone when it fails', async () => {
    answer(502, { error: 'Meta is down.' });
    await expect(use(() => useAdsOverview('act_1', week)).refresh()).resolves.toBeUndefined();
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('looks at the saved numbers when only the wait was too long', async () => {
    answer(504, null);
    await use(() => useAdsOverview('act_1', week)).refresh();
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate.mock.calls[1]).toEqual([]);
  });

  it('does nothing without an account', async () => {
    await use(() => useAdsOverview(null, week)).refresh();
    expect(useSWR.mock.calls[0]![0]).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });
});

it('after a change looks at the saved numbers now and 6 seconds later, never at Meta', () => {
  vi.useFakeTimers();
  const overview = use(() => useAdsOverview('act_1', week));
  overview.reload();
  overview.reload();
  expect(mutate).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(6_000);
  expect(mutate).toHaveBeenCalledTimes(3);
  expect(fetched).not.toHaveBeenCalled();
});

it('never repeats the read of form answers by itself: each one asks Google', () => {
  use(() => useGoogleAdsReport('1', 'leads', week));
  expect(useSWR.mock.calls[0]![2]).toMatchObject({
    shouldRetryOnError: false,
    revalidateIfStale: false,
    revalidateOnFocus: false,
  });
  use(() => useGoogleAdsReport('1', 'devices', week));
  expect(useSWR.mock.calls[1]![2].shouldRetryOnError).toBeUndefined();
});
