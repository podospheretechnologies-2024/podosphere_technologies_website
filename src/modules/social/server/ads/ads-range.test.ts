import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
  },
}));

import { lastDays } from '@/shared/lib/metric-window';
import { adsRange } from './ads-range';

const THIRTY = { since: '2026-12-03', until: '2027-01-01' };

describe('the days of the Ads page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 1 January, 01:00 in India; still 31 December in UTC.
    vi.setSystemTime(new Date('2026-12-31T19:30:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('"30 days" is the shared window that Home uses, today included', async () => {
    const home = lastDays(30, 'Asia/Kolkata');
    expect(await adsRange('org', { mode: 'preset', datePreset: 'last_30d' })).toEqual(THIRTY);
    expect(THIRTY).toEqual({ since: home.fromDay, until: home.toDay });
    expect(await adsRange('org', { mode: 'preset', datePreset: 'last_7d' })).toEqual({
      since: '2026-12-26',
      until: '2027-01-01',
    });
    const custom = { since: '2026-11-01', until: '2026-11-05' };
    expect(await adsRange('org', { mode: 'range', ...custom })).toEqual(custom);
  });
});
