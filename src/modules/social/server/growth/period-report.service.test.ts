import { beforeEach, describe, expect, it, vi } from 'vitest';

const { reports, load } = vi.hoisted(() => ({
  reports: { updateMany: vi.fn(), findFirst: vi.fn(), findFirstOrThrow: vi.fn(), create: vi.fn() },
  load: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialPeriodReport: reports } }));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
vi.mock('./growth.service', () => ({ overview: load }));
vi.mock('./records.service', () => ({ contentStage: vi.fn() }));
vi.mock('./content-sheet.service', () => ({ contentSheetService: {} }));
vi.mock('./growth-scope', () => ({ workerScope: vi.fn() }));
vi.mock('../insights/insights.service', () => ({ insightsSummary: vi.fn() }));

import type { ClientInsights } from '../../types/insights';
import { periodReportEditSchema, periodReportMakeSchema } from './period-report.schema';
import { lateSources, periodReportsService } from './period-report.service';

const gc = {
  organizationId: 'org-a',
  customerId: 'client-a',
  customerName: 'Client A',
  scope: { organizationId: 'org-a', customerIds: ['client-a'] },
};
const ENDED = new Date('2026-11-15T18:30:00.000Z');
const source = (state: string, lastSyncedAt: string | null, reason: string | null = null) => ({
  state,
  lastSyncedAt,
  reason,
});
const insights = (over: Record<string, unknown>) =>
  ({
    shopify: source('not_connected', null),
    metaAds: source('not_connected', null),
    website: source('not_connected', null),
    ...over,
  }) as unknown as ClientInsights;

describe('sources that are not complete', () => {
  it('waits for a source that was last read before the period ended', () => {
    const before = source('ok', '2026-11-15T18:29:00.000Z');
    const after = source('ok', '2026-11-15T18:31:00.000Z');
    expect(lateSources(insights({ shopify: before, metaAds: after }), ENDED, true)).toEqual({
      late: ['Shopify'],
      broken: [],
    });
  });

  it('does not wait for ads that are not running or for a source that is not connected', () => {
    const old = source('no_data', '2026-10-01T00:00:00.000Z');
    expect(lateSources(insights({ metaAds: old }), ENDED, false).late).toEqual([]);
    expect(lateSources(insights({}), ENDED, true).late).toEqual([]);
  });

  it('names a broken login instead of waiting for it', () => {
    const broken = source('error', '2026-10-01T00:00:00.000Z', 'Connect the store again.');
    expect(lateSources(insights({ shopify: broken }), ENDED, false)).toEqual({
      late: [],
      broken: [{ name: 'Shopify', reason: 'Connect the store again.' }],
    });
  });
});

describe('changing and approving', () => {
  beforeEach(() => vi.clearAllMocks());
  const own = { id: 'r1', organizationId: 'org-a', customerId: 'client-a' };

  it('changes only an open draft of the same client', async () => {
    reports.updateMany.mockResolvedValue({ count: 1 });
    await periodReportsService.update(gc, 'r1', { headline: 'New line' });
    expect(reports.updateMany).toHaveBeenCalledWith({
      where: { ...own, status: 'draft' },
      data: { headline: 'New line' },
    });
  });

  it('refuses to change an approved report, and hides one of another client', async () => {
    reports.updateMany.mockResolvedValue({ count: 0 });
    reports.findFirst.mockResolvedValueOnce({ id: 'r1' });
    await expect(periodReportsService.update(gc, 'r1', { headline: 'x' })).rejects.toMatchObject({
      status: 409,
    });
    reports.findFirst.mockResolvedValueOnce(null);
    await expect(periodReportsService.setApproved(gc, 'r1', true, 'u')).rejects.toMatchObject({
      status: 404,
    });
    expect(reports.findFirst).toHaveBeenLastCalledWith({ where: own, select: { id: true } });
  });

  it('remembers who approved and forgets it when the report is opened again', async () => {
    reports.updateMany.mockResolvedValue({ count: 1 });
    await periodReportsService.setApproved(gc, 'r1', true, 'user-a');
    expect(reports.updateMany.mock.calls[0][0]).toMatchObject({
      where: { ...own, status: 'draft' },
      data: { status: 'approved', approvedById: 'user-a' },
    });
    await periodReportsService.setApproved(gc, 'r1', false, 'user-a');
    expect(reports.updateMany.mock.calls[1][0].data).toEqual({
      status: 'draft',
      approvedById: null,
      approvedAt: null,
    });
  });

  it('makes no report of a period that is not over or is too old', async () => {
    await expect(periodReportsService.make(gc, 'daily', '2099-01-01')).rejects.toThrow(/over/);
    await expect(periodReportsService.make(gc, 'weekly', '2020-01-01')).rejects.toThrow(/last 90/);
    expect(load).not.toHaveBeenCalled();
  });
});

describe('what the routes accept', () => {
  it('refuses dates that do not exist and lists without every section', () => {
    expect(periodReportMakeSchema.safeParse({ kind: 'daily', day: '2026-02-30' }).success).toBe(
      false
    );
    expect(periodReportMakeSchema.safeParse({ kind: 'monthly' }).success).toBe(false);
    expect(periodReportEditSchema.safeParse({ lines: { ads: ['a'] } }).success).toBe(false);
  });
});
