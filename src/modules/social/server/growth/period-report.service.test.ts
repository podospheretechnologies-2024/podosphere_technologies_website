import { beforeEach, describe, expect, it, vi } from 'vitest';

const { reports, db, load, readClientSheet, P2002 } = vi.hoisted(() => ({
  reports: { updateMany: vi.fn(), findFirst: vi.fn(), findFirstOrThrow: vi.fn(), create: vi.fn() },
  db: {
    socialPost: { findMany: vi.fn() },
    socialGrowthSettings: { findFirst: vi.fn() },
  },
  load: vi.fn(),
  readClientSheet: vi.fn(),
  P2002: class extends Error {
    code = 'P2002';
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialPeriodReport: reports, ...db } }));
vi.mock('@/generated/prisma/client', () => ({ Prisma: { PrismaClientKnownRequestError: P2002 } }));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
vi.mock('./growth.service', () => ({ overview: load }));
vi.mock('./records.service', () => ({
  contentStage: (post: { state: string; approvalStep: string | null }) =>
    post.approvalStep ? 'client_review' : { QUEUE: 'scheduled', PUBLISHED: 'posted' }[post.state],
}));
vi.mock('./content-sheet.service', () => ({
  linkFromRow: (row: unknown) => (row ? { spreadsheetId: 's', tab: null } : null),
  readClientSheet,
}));
vi.mock('./growth-scope', () => ({ workerScope: vi.fn() }));
vi.mock('../insights/insights.service', () => ({ insightsSummary: vi.fn() }));

import { periodReportEditSchema, periodReportMakeSchema } from './period-report.schema';
import { lateSources, type ReportSources, type SourceReading } from './period-report-sources';
import { numbersOf, periodReportsService, plannedOf } from './period-report.service';

const gc = {
  organizationId: 'org-a',
  customerId: 'client-a',
  customerName: 'Client A',
  scope: { organizationId: 'org-a', customerIds: ['client-a'] },
};
const VERSION = '2026-11-16T05:00:00.000Z';
beforeEach(() => vi.resetAllMocks());

describe('sources that are not complete', () => {
  const read = (over: Partial<SourceReading> & { at: string | null }): SourceReading => ({
    name: over.name ?? 'Meta ads',
    readAt: over.at ? new Date(over.at) : null,
    endedAt: over.endedAt ?? new Date('2026-11-15T18:30:00.000Z'),
    error: over.error ?? null,
  });

  it('waits for a source that was last read before the period ended, or never', () => {
    expect(
      lateSources([
        read({ name: 'Shopify', at: '2026-11-15T18:29:00.000Z' }),
        read({ name: 'Meta ads', at: '2026-11-15T18:31:00.000Z' }),
        read({ name: 'Google Analytics', at: null }),
      ])
    ).toEqual({ late: ['Shopify', 'Google Analytics'], broken: [] });
  });

  it('takes the day of a source from its own time zone', () => {
    const at = '2026-11-15T20:00:00.000Z';
    const newYork = new Date('2026-11-16T05:00:00.000Z');
    expect(lateSources([read({ at })]).late).toEqual([]);
    expect(lateSources([read({ at, endedAt: newYork })]).late).toEqual(['Meta ads']);
  });

  it('does not trust the ads when one of two accounts needs a new login', () => {
    expect(
      lateSources([
        read({ at: '2026-11-16T01:00:00.000Z' }),
        read({ at: '2026-10-01T00:00:00.000Z', error: 'Reconnect B.' }),
      ])
    ).toEqual({ late: [], broken: [{ name: 'Meta ads', reason: 'Reconnect B.' }] });
  });
});

describe('numbers of one period', () => {
  const data = (over: Record<string, unknown> = {}) =>
    ({
      range: { from: '2026-11-09' },
      store: { connected: true },
      hasAds: true,
      hasMetaAds: true,
      hasGoogleAds: false,
      googleError: null,
      totals: {
        sales: 900,
        orders: 3,
        sessions: 50,
        spend: 100,
        metaPurchases: 2,
        metaRevenue: 400,
        metaLeads: 5,
        googleConversions: null,
      },
      ...over,
    }) as unknown as Parameters<typeof numbersOf>[0];
  const sources = (covered: string[], storeVisits = true, allGoogleAds = true) =>
    ({
      storeVisits,
      allGoogleAds,
      covers: (name: string, from: string) => covered.includes(name) && from >= '2026-11-05',
    }) as unknown as ReportSources;
  const all = ['Shopify', 'Meta ads', 'Google Analytics'];

  it('leaves out a period that starts before the first saved day', () => {
    const early = data({ range: { from: '2026-11-01' } });
    expect(Object.values(numbersOf(early, sources(all))).every((value) => value === null)).toBe(
      true
    );
    expect(numbersOf(data(), sources(all))).toMatchObject({ sales: 900, spend: 100, leads: 5 });
  });

  it('never shows visits of Google Analytics as store visits', () => {
    expect(numbersOf(data(), sources(all, false)).sessions).toBeNull();
    const website = data({ store: { connected: false } });
    expect(numbersOf(website, sources(all, false)).sessions).toBe(50);
  });

  it('adds the leads of Google, and gives none when Google did not answer', () => {
    const google = { hasGoogleAds: true, totals: { ...data().totals, googleConversions: 2.4 } };
    expect(numbersOf(data(google), sources(all)).leads).toBe(7);
    const failed = numbersOf(data({ ...google, googleError: 'No answer' }), sources(all));
    expect(failed).toMatchObject({ leads: null, spend: null, adPurchases: 2 });
    const several = numbersOf(data(google), sources(all, true, false));
    expect(several).toMatchObject({ leads: null, spend: null, adPurchases: 2 });
  });

  it('counts for a client that only has Google Ads', () => {
    const totals = { ...data().totals, metaLeads: null, googleConversions: 3 };
    const google = data({ hasMetaAds: false, hasGoogleAds: true, totals });
    expect(numbersOf(google, sources([]))).toMatchObject({ leads: 3, spend: 100 });
  });
});

describe('the plan', () => {
  const post = (group: string, over: Record<string, unknown> = {}) => ({
    group,
    state: 'QUEUE',
    approvalStep: null,
    publishDate: new Date('2026-11-17T04:30:00.000Z'),
    title: null,
    content: group,
    ...over,
  });
  const row = (dateValue: string, values: Record<string, string>) => ({ dateValue, values });
  const plan = () => plannedOf(gc, '2026-11-16', '2026-11-22', 'Asia/Kolkata');

  it('takes nothing from a sheet when it is not clear whose rows they are', async () => {
    db.socialPost.findMany.mockResolvedValue([]);
    db.socialGrowthSettings.findFirst.mockResolvedValue({ contentSheetUrl: 's' });
    readClientSheet.mockResolvedValue({
      rows: [],
      shown: [row('2026-11-18', { Caption: 'Of another client' })],
      problem: 'This sheet has several brands.',
    });
    expect(await plan()).toMatchObject({
      planned: [],
      sheetError: 'This sheet has several brands.',
    });
  });

  it('shows only finished captions of the sheet, never notes, held or rejected rows', async () => {
    db.socialPost.findMany.mockResolvedValue([post('Booked day')]);
    db.socialGrowthSettings.findFirst.mockResolvedValue({ contentSheetUrl: 's' });
    readClientSheet.mockResolvedValue({
      problem: null,
      rows: [
        row('2026-11-17', { Caption: 'Same day as a post' }),
        row('2026-11-18', { Caption: 'New shoes', Topic: 'Secret idea', Format: 'Reel' }),
        row('2026-11-19', { Caption: '[HOLD: price?] Sale', Topic: 'x' }),
        row('2026-11-20', { Caption: 'No good', Status: 'Rejected' }),
        row('2026-11-21', { Caption: '', Topic: 'Only an idea' }),
        row('2026-11-22', { Caption: 'Maybe', Status: 'Not approved' }),
        row('2026-11-22', { Caption: 'Agreed', Status: 'Approved' }),
        row('2026-11-30', { Caption: 'Later' }),
      ],
    });
    const found = await plan();
    expect(found.planned.map(({ day, text, format }) => [day, text, format])).toEqual([
      ['2026-11-17', 'Booked day', null],
      ['2026-11-18', 'New shoes', 'Reel'],
      ['2026-11-22', 'Agreed', null],
    ]);
    expect(found).toMatchObject({ held: 1, withoutCaption: 1, inReview: 1 });
  });

  it('keeps a post that is already out, and leaves out one the client has not approved', async () => {
    db.socialPost.findMany.mockResolvedValue([
      post('Out', { state: 'PUBLISHED' }),
      post('Waiting', { state: 'DRAFT', approvalStep: 'CLIENT' }),
    ]);
    db.socialGrowthSettings.findFirst.mockResolvedValue(null);
    expect((await plan()).planned).toEqual([
      { day: '2026-11-17', time: '10:00 AM', text: 'Out', format: null },
    ]);
  });
});

describe('changing and approving', () => {
  const own = { id: 'r1', organizationId: 'org-a', customerId: 'client-a' };
  const version = VERSION;

  it('changes only the version of an open draft that was read', async () => {
    reports.updateMany.mockResolvedValue({ count: 1 });
    await periodReportsService.update(gc, 'r1', { version, headline: 'New line' });
    expect(reports.updateMany).toHaveBeenCalledWith({
      where: { ...own, status: 'draft', updatedAt: new Date(version) },
      data: { headline: 'New line' },
    });
  });

  it('says why a change was not taken, and hides a report of another client', async () => {
    const edit = () => periodReportsService.update(gc, 'r1', { version, headline: 'x' });
    reports.updateMany.mockResolvedValue({ count: 0 });
    reports.findFirst.mockResolvedValueOnce({ status: 'approved' });
    await expect(edit()).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/is approved/),
    });
    reports.findFirst.mockResolvedValueOnce({ status: 'draft' });
    await expect(edit()).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/Someone changed/),
    });
    reports.findFirst.mockResolvedValueOnce(null);
    await expect(
      periodReportsService.setApproved(gc, 'r1', { approved: true, version }, 'u')
    ).rejects.toMatchObject({ status: 404 });
    expect(reports.findFirst).toHaveBeenLastCalledWith({ where: own, select: { status: true } });
  });

  it('remembers who approved and forgets it when the report is opened again', async () => {
    reports.updateMany.mockResolvedValue({ count: 1 });
    await periodReportsService.setApproved(gc, 'r1', { approved: true, version }, 'user-a');
    expect(reports.updateMany.mock.calls[0][0]).toMatchObject({
      where: { ...own, status: 'draft', updatedAt: new Date(version) },
      data: { status: 'approved', approvedById: 'user-a' },
    });
    await periodReportsService.setApproved(gc, 'r1', { approved: false, version }, 'user-a');
    expect(reports.updateMany.mock.calls[1][0].data).toEqual({
      status: 'draft',
      approvedById: null,
      approvedAt: null,
    });
  });
});

describe('making a report', () => {
  it('refuses a period that is not over or is too old', async () => {
    await expect(periodReportsService.make(gc, 'daily', '2099-01-01')).rejects.toThrow(/over/);
    await expect(periodReportsService.make(gc, 'weekly', '2020-01-01')).rejects.toThrow(/last 90/);
    expect(load).not.toHaveBeenCalled();
  });

  it('opens a report that is there instead of writing over it', async () => {
    reports.findFirst.mockResolvedValue({ id: 'r1' });
    expect(await periodReportsService.make(gc, 'daily', null)).toEqual({ id: 'r1', made: false });
    expect(load).not.toHaveBeenCalled();
    expect(reports.updateMany).not.toHaveBeenCalled();
  });
});

describe('what the routes accept', () => {
  it('refuses dates that do not exist and lists without every section', () => {
    expect(periodReportMakeSchema.safeParse({ kind: 'daily', day: '2026-02-30' }).success).toBe(
      false
    );
    expect(periodReportMakeSchema.safeParse({ kind: 'monthly' }).success).toBe(false);
    const edit = (input: object) => periodReportEditSchema.safeParse(input).success;
    expect(edit({ version: VERSION, headline: 'A line' })).toBe(true);
    expect(edit({ version: VERSION, lines: { ads: ['a'] } })).toBe(false);
    expect(edit({ headline: 'A line' })).toBe(false);
  });
});
