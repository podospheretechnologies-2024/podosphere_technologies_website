import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('./report.queue', () => ({ getReportQueue: vi.fn(), REPORT_JOB: {} }));

import { monthBefore, previousMetrics } from './report.service';

const month = (start: string, end: string) => ({
  periodStart: new Date(`${start}T00:00:00.000Z`),
  periodEnd: new Date(`${end}T23:59:59.999Z`),
});
const days = (period: ReturnType<typeof monthBefore>) => [
  period.periodStart.toISOString().slice(0, 10),
  period.periodEnd.toISOString().slice(0, 10),
];

describe('the month before', () => {
  it('is the whole month once the reported month is over', () => {
    expect(days(monthBefore(month('2026-12-01', '2026-12-31'), '2027-01-01'))).toEqual([
      '2026-11-01',
      '2026-11-30',
    ]);
    expect(days(monthBefore(month('2027-01-01', '2027-01-31'), '2027-02-01'))[0]).toBe(
      '2026-12-01'
    );
  });

  it('is only the same days while the month is still running', () => {
    expect(days(monthBefore(month('2026-12-01', '2026-12-31'), '2026-12-10'))).toEqual([
      '2026-11-01',
      '2026-11-10',
    ]);
    // February has no 30th.
    expect(days(monthBefore(month('2027-03-01', '2027-03-31'), '2027-03-30'))[1]).toBe(
      '2027-02-28'
    );
  });
});

describe('what is compared', () => {
  const metrics = {
    publishedPosts: 0,
    leads: 0,
    inboxThreads: 0,
    socialReach: 0,
    socialImpressions: 0,
    adSpend: [],
    adImpressions: 0,
    adClicks: 0,
    adLeads: 0,
  };
  const nothing = { hasReach: false, hasImpressions: false, hasAds: false };

  it('is nothing when the client was not here yet', () => {
    expect(previousMetrics({ metrics, ...nothing }, 'November 2026')).toBeNull();
  });

  it('leaves out a number that was not saved instead of calling it zero', () => {
    const before = previousMetrics(
      { metrics: { ...metrics, leads: 3 }, ...nothing },
      'November 2026'
    );
    expect(before).toMatchObject({ leads: 3, publishedPosts: 0, socialReach: null, adSpend: null });
  });
});
