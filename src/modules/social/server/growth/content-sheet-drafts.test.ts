import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleSheetRow } from '../../types/google-sheets';

vi.mock('server-only', () => ({}));
vi.mock('../google-sheets/google-sheets.service', () => ({
  googleSheetsService: { clientSpreadsheet: vi.fn(), isConfigured: () => true },
  spreadsheetIdFromLink: (link: string | null) => link,
  spreadsheetUrl: (id: string) => id,
}));
vi.mock('../analytics/analytics.service', () => ({ analyticsService: { bestTimes: vi.fn() } }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { sheetDraftsReady: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../posts/post.service', () => ({ postService: { create: vi.fn(), remove: vi.fn() } }));
vi.mock('../tags/tag.repository', () => ({
  tagRepository: { findByName: vi.fn(), create: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
    upsert: vi.fn(),
  });
  return {
    prisma: {
      organization: model(),
      socialCustomer: model(),
      socialGrowthSettings: model(),
      socialGoogleSheetsConnection: model(),
      socialIntegration: model(),
      socialPost: model(),
      socialSheetDraft: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { googleSheetsService } from '../google-sheets/google-sheets.service';
import { analyticsService } from '../analytics/analytics.service';
import { notificationService } from '../notifications/notification.service';
import { postService } from '../posts/post.service';
import { tagRepository } from '../tags/tag.repository';
import { contentSheetDraftsService } from './content-sheet-drafts.service';
import { contentSheetService } from './content-sheet.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;

const GC = {
  scope: { organizationId: 'org', customerIds: ['client-a'] },
  organizationId: 'org',
  customerId: 'client-a',
  customerName: 'Client A',
};
const IG = { id: 'ig', name: 'Insta', providerIdentifier: 'instagram' };
const FB = { id: 'fb', name: 'Page', providerIdentifier: 'facebook' };

let index = 1;
function row(date: string | null, values: Record<string, string> = {}): GoogleSheetRow {
  index += 1;
  return {
    sheetName: 'Jan',
    rowIndex: index,
    dateValue: date,
    content: '',
    values: { Topic: `Topic ${index}`, 'Caption & CTA': `Caption ${index}`, ...values },
  };
}

function sheet(rows: GoogleSheetRow[]) {
  mocked(googleSheetsService.clientSpreadsheet).mockResolvedValue({
    sheetNames: ['Jan'],
    rows,
    name: 'S',
    url: 'u',
    syncedAt: '',
  });
}

const bodies = () => mocked(postService.create).mock.calls.map((call) => call[1]);
/** Row keys claimed so far, as the unique index would hold them. */
let claimed: Map<string, string | null>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  // 27 Dec 2026, 01:00 in India: still the 26th in UTC.
  vi.setSystemTime(new Date('2026-12-26T19:30:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  claimed = new Map();
  let made = 0;
  mocked(postService.create).mockImplementation(async () => ({ group: `group-${(made += 1)}` }));
  mocked(tagRepository.findByName).mockResolvedValue({ id: 'tag' });
  mocked(analyticsService.bestTimes).mockResolvedValue({ suggested: [] });
  mocked(notificationService.sheetDraftsReady).mockResolvedValue(null);
  db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  db.socialGrowthSettings.findFirst.mockResolvedValue({
    contentSheetUrl: 'sheet-1',
    contentSheetTab: null,
    contentSheetBrand: null,
  });
  db.socialGrowthSettings.findMany.mockResolvedValue([]);
  db.socialGrowthSettings.updateMany.mockResolvedValue({ count: 1 });
  db.socialCustomer.findMany.mockResolvedValue([]);
  db.socialIntegration.findMany.mockResolvedValue([IG, FB]);
  db.socialPost.findMany.mockResolvedValue([]);
  db.socialPost.updateMany.mockResolvedValue({ count: 1 });
  db.socialSheetDraft.create.mockImplementation(async ({ data }: { data: { rowKey: string } }) => {
    if (claimed.has(data.rowKey))
      throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
    claimed.set(data.rowKey, null);
  });
  db.socialSheetDraft.updateMany.mockImplementation(
    async ({
      where,
      data,
    }: {
      where: { rowKey: string; group?: null };
      data: { group?: string };
    }) => {
      if (!data.group) return { count: 0 };
      claimed.set(where.rowKey, data.group);
      return { count: 1 };
    }
  );
  db.socialSheetDraft.deleteMany.mockImplementation(
    async ({ where }: { where: { rowKey: string } }) => {
      claimed.delete(where.rowKey);
      return { count: 1 };
    }
  );
  db.socialSheetDraft.findMany.mockImplementation(async () =>
    [...claimed].filter(([, group]) => group).map(([key]) => ({ rowKey: key }))
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('content sheet drafts', () => {
  it('makes tagged drafts in internal review, with the brief in the description', async () => {
    sheet([
      row('2027-01-04', { Format: 'Reel', Topic: 'Tea', 'Caption & CTA': 'Hello. CTA: Order now' }),
    ]);
    expect(await contentSheetDraftsService.run(GC)).toEqual({
      created: 1,
      skipped: [],
      message: null,
    });
    expect(mocked(postService.create).mock.calls[0]).toEqual([
      { organizationId: 'org', customerIds: ['client-a'] },
      {
        type: 'draft',
        date: '2027-01-04T05:30:00.000Z', // 11:00 in India
        tagIds: ['tag'],
        posts: [
          {
            integrationId: 'ig',
            values: [{ content: 'Hello.\nOrder now', mediaIds: [], delay: 0 }],
          },
          {
            integrationId: 'fb',
            values: [{ content: 'Hello.\nOrder now', mediaIds: [], delay: 0 }],
          },
        ],
      },
      'WEB',
    ]);
    expect(db.socialPost.updateMany).toHaveBeenCalledWith({
      where: { organizationId: 'org', customerId: 'client-a', group: 'group-1', deletedAt: null },
      data: { approvalStep: 'INTERNAL', description: 'Format: Reel\nTopic: Tea' },
    });
    expect([...claimed.values()]).toEqual(['group-1']);
  });

  it('looks from tomorrow to 30 days ahead, in Indian days', async () => {
    sheet([row('2026-12-27'), row('2026-12-28'), row('2027-01-26'), row('2027-01-27'), row(null)]);
    const result = await contentSheetDraftsService.run(GC);
    expect(result).toMatchObject({ created: 2, skipped: [] });
    expect(bodies().map((body) => body.date.slice(0, 10))).toEqual(['2026-12-28', '2027-01-26']);
  });

  it('only reads channels and posts of this client', async () => {
    sheet([row('2027-01-04')]);
    await contentSheetDraftsService.run(GC);
    const own = { organizationId: 'org', customerId: 'client-a', deletedAt: null };
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toEqual({
      ...own,
      disabled: false,
      inBetweenSteps: false,
    });
    expect(db.socialPost.findMany.mock.calls[0][0].where).toMatchObject(own);
    expect(db.socialSheetDraft.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org',
      customerId: 'client-a',
    });
  });

  it('makes nothing from a sheet with several brands until one is chosen', async () => {
    sheet([row('2027-01-04', { Brand: 'A' }), row('2027-01-05', { Brand: 'B' })]);
    const result = await contentSheetDraftsService.run(GC);
    expect(result).toEqual({
      created: 0,
      skipped: [],
      message: "This sheet has several brands. Choose this client's brand in Setup.",
    });
    expect(postService.create).not.toHaveBeenCalled();

    db.socialGrowthSettings.findFirst.mockResolvedValue({
      contentSheetUrl: 'sheet-1',
      contentSheetTab: null,
      contentSheetBrand: 'b',
    });
    expect(await contentSheetDraftsService.run(GC)).toMatchObject({ created: 1, message: null });
    expect(bodies()[0].date).toContain('2027-01-05');
  });

  it('does not take rows from a tab that is linked to another client', async () => {
    db.socialGrowthSettings.findMany.mockResolvedValue([
      {
        customerId: 'client-b',
        contentSheetUrl: 'sheet-1',
        contentSheetTab: 'Jan',
        contentSheetBrand: null,
      },
    ]);
    sheet([row('2027-01-04')]);
    db.socialCustomer.findMany.mockResolvedValueOnce([{ id: 'client-b' }]);
    expect(await contentSheetDraftsService.run(GC)).toMatchObject({ created: 0 });
    // A deleted client no longer holds its tab.
    expect(await contentSheetDraftsService.run(GC)).toMatchObject({ created: 1 });
  });

  it('makes nothing from a sheet with a tab per client until the tab is chosen', async () => {
    const tabs = (rows: GoogleSheetRow[]) =>
      mocked(googleSheetsService.clientSpreadsheet).mockResolvedValue({
        sheetNames: ['Client A', 'Siyara Jan'],
        rows,
      });
    tabs([
      { ...row('2027-01-04'), sheetName: 'Client A' },
      { ...row('2027-01-05'), sheetName: 'Siyara Jan' },
    ]);
    db.socialCustomer.findMany.mockResolvedValue([{ id: 'client-b', name: 'Siyara' }]);
    expect(await contentSheetDraftsService.run(GC)).toEqual({
      created: 0,
      skipped: [],
      message:
        'The tab "Siyara Jan" looks like another client\'s. Choose this client\'s tab in Setup.',
    });
    expect(postService.create).not.toHaveBeenCalled();

    db.socialGrowthSettings.findFirst.mockResolvedValue({
      contentSheetUrl: 'sheet-1',
      contentSheetTab: 'Client A',
      contentSheetBrand: null,
    });
    expect(await contentSheetDraftsService.run(GC)).toMatchObject({ created: 1, message: null });
  });

  it('never drafts a row twice, also when it moved, its caption changed or the draft was deleted', async () => {
    const first = row('2027-01-04', { Topic: 'Tea' });
    sheet([first]);
    await contentSheetDraftsService.run(GC);
    sheet([row('2027-01-04', { Topic: 'tea ', 'Caption & CTA': 'New words' })]);
    const again = await contentSheetDraftsService.run(GC);
    expect(again).toEqual({
      created: 0,
      skipped: [{ date: '2027-01-04', reason: 'Already made from this sheet' }],
      message: null,
    });
    expect(postService.create).toHaveBeenCalledTimes(1);
  });

  it('does not make a second draft when a row gets another date in the sheet', async () => {
    sheet([row('2027-01-06', { Topic: 'Tea', 'Caption & CTA': 'Hello' }), row('2027-01-07')]);
    db.socialPost.findMany.mockResolvedValue([
      { integrationId: 'ig', publishDate: new Date('2027-01-04T05:30:00.000Z'), content: 'Hello' },
      { integrationId: 'fb', publishDate: new Date('2027-01-04T05:30:00.000Z'), content: 'Hello' },
    ]);
    expect(await contentSheetDraftsService.run(GC)).toEqual({
      created: 1,
      skipped: [{ date: '2027-01-06', reason: 'This caption is already in the Calendar' }],
      message: null,
    });
  });

  it('gives a row to one of two runs at the same time', async () => {
    sheet([row('2027-01-04')]);
    const results = await Promise.all([
      contentSheetDraftsService.run(GC),
      contentSheetDraftsService.run(GC),
    ]);
    expect(results.map((result) => result.created).sort()).toEqual([0, 1]);
    expect(postService.create).toHaveBeenCalledTimes(1);
  });

  it('leaves out channels that already have a post that day', async () => {
    sheet([row('2027-01-04'), row('2027-01-05')]);
    db.socialPost.findMany.mockResolvedValue([
      { integrationId: 'ig', publishDate: new Date('2027-01-03T19:00:00.000Z') }, // 4 Jan, 00:30 in India
      { integrationId: 'ig', publishDate: new Date('2027-01-05T06:00:00.000Z') },
      { integrationId: 'fb', publishDate: new Date('2027-01-05T06:00:00.000Z') },
    ]);
    const result = await contentSheetDraftsService.run(GC);
    expect(result).toMatchObject({
      created: 1,
      skipped: [{ date: '2027-01-05', reason: 'Already has a post that day' }],
    });
    expect(bodies()[0].posts.map((post: { integrationId: string }) => post.integrationId)).toEqual([
      'fb',
    ]);
  });

  it('skips bad rows with a reason and goes on after one that fails', async () => {
    sheet([
      row('2027-01-04', { Status: 'Posted' }),
      row('2027-01-05', { 'Caption & CTA': '' }),
      row('2027-01-06', { Platform: 'LinkedIn' }),
      row('2027-01-07'),
      row('2027-01-08'),
    ]);
    mocked(postService.create).mockRejectedValueOnce(new Error('database away'));
    const result = await contentSheetDraftsService.run(GC);
    expect(result.created).toBe(1);
    expect(result.skipped).toEqual([
      { date: '2027-01-04', reason: 'Marked as finished or on hold in the sheet' },
      { date: '2027-01-05', reason: 'No caption yet' },
      { date: '2027-01-06', reason: 'LinkedIn not connected' },
      { date: '2027-01-07', reason: 'Could not make this draft' },
    ]);
    // The failed row is free again for the next run.
    expect(claimed.size).toBe(1);
  });

  it('removes the post when it could not be put in internal review', async () => {
    sheet([row('2027-01-04')]);
    db.socialPost.updateMany.mockRejectedValueOnce(new Error('database away'));
    mocked(postService.remove).mockResolvedValue(undefined);
    expect(await contentSheetDraftsService.run(GC)).toMatchObject({ created: 0 });
    expect(postService.remove).toHaveBeenCalledWith(
      { organizationId: 'org', customerIds: ['client-a'] },
      'group-1'
    );
    expect(claimed.size).toBe(0);
  });

  it("uses the sheet's time, else the best hour, and spreads posts of one day", async () => {
    // 4 Jan 2027 is a Monday.
    mocked(analyticsService.bestTimes).mockResolvedValue({
      suggested: [
        { weekday: 0, hour: 9 },
        { weekday: 1, hour: 19 },
      ],
    });
    sheet([
      row('2027-01-04', { Time: '6:30 PM' }),
      row('2027-01-04'),
      row('2027-01-04'),
      row('2027-01-05'),
    ]);
    await contentSheetDraftsService.run(GC);
    expect(bodies().map((body) => body.date)).toEqual([
      '2027-01-04T13:00:00.000Z', // 18:30
      '2027-01-04T13:30:00.000Z', // 19:00
      '2027-01-04T15:30:00.000Z', // 21:00
      '2027-01-05T03:30:00.000Z', // no Tuesday hour: the best hour overall
    ]);
  });

  it('stops at 30 drafts without splitting a day', async () => {
    const days = Array.from({ length: 15 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
    sheet(
      days
        .flatMap((date) => [row(date), row(date), row(date)])
        .slice(0, 44)
        .filter((_, i) => i !== 0)
    );
    const result = await contentSheetDraftsService.run(GC);
    expect(result.created).toBe(29);
    expect(result.skipped).toHaveLength(14);
    expect(result.skipped[0]).toMatchObject({
      date: '2027-01-11',
      reason: expect.stringContaining('limit of 30'),
    });
  });
});

describe('daily drafts', () => {
  const linked = (customerId: string) => ({
    organizationId: 'org',
    customerId,
    contentSheetUrl: 'sheet-1',
  });

  it('runs clients with the switch on, reads a shared sheet once and survives a failure', async () => {
    db.socialGrowthSettings.findMany.mockResolvedValueOnce([
      linked('client-a'),
      linked('client-b'),
      linked('gone'),
      linked('client-c'),
    ]);
    db.socialCustomer.findMany.mockResolvedValueOnce(
      ['client-a', 'client-b', 'client-c'].map((id) => ({ id, organizationId: 'org', name: id }))
    );
    sheet([row('2027-01-04')]);
    db.socialIntegration.findMany
      .mockResolvedValueOnce([IG])
      .mockRejectedValueOnce(new Error('database away'));
    // The claim key is per client in the database.
    const result = await contentSheetDraftsService.runDaily().finally(() => claimed.clear());

    expect(db.socialGrowthSettings.findMany.mock.calls[0][0].where).toEqual({
      sheetAutoDrafts: true,
      contentSheetUrl: { not: null },
    });
    expect(result.clients).toBe(3);
    expect(mocked(googleSheetsService.clientSpreadsheet).mock.calls.map((call) => call[2])).toEqual(
      [true, false, false].map((force) => ({ force, liveWhenOld: true }))
    );
    expect(notificationService.sheetDraftsReady).toHaveBeenCalledExactlyOnceWith(
      'org',
      expect.objectContaining({ name: 'client-a' }),
      1
    );
    expect(mocked(postService.create).mock.calls[0][2]).toBe('AUTOPOST');
  });
});

describe('sheet settings', () => {
  it('shows only the chosen brand in the status list', async () => {
    db.socialGrowthSettings.findFirst.mockResolvedValue({
      contentSheetUrl: 'sheet-1',
      contentSheetTab: null,
      contentSheetBrand: 'A',
      sheetAutoDrafts: true,
    });
    db.socialGoogleSheetsConnection.findUnique.mockResolvedValue({ email: 'x@example.com' });
    sheet([row('2027-01-04', { Brand: 'a' }), row('2027-01-05', { Brand: 'B' })]);
    const status = await contentSheetService.status(GC, { canConnect: false });
    expect(status).toMatchObject({ brand: 'A', brands: ['a', 'B'], autoDrafts: true, error: null });
    expect(status.rows.map((item) => item.date)).toEqual(['2027-01-04']);
  });

  it('forgets the brand and the switch when another sheet is linked, not when the tab changes', async () => {
    db.socialGrowthSettings.findFirst.mockResolvedValue({ contentSheetUrl: 'sheet-1' });
    await contentSheetService.setLink(GC, { link: 'sheet-1', tab: 'Feb' });
    expect(db.socialGrowthSettings.upsert.mock.calls[0][0].update).toEqual({
      contentSheetUrl: 'sheet-1',
      contentSheetTab: 'Feb',
    });
    await contentSheetService.setLink(GC, { link: 'sheet-2', tab: null });
    expect(db.socialGrowthSettings.upsert.mock.calls[1][0].update).toMatchObject({
      contentSheetBrand: null,
      sheetAutoDrafts: false,
    });
  });

  it('changes options only for this client with a linked sheet', async () => {
    await contentSheetService.setOptions(GC, { autoDrafts: true });
    expect(db.socialGrowthSettings.updateMany.mock.calls[0][0]).toEqual({
      where: { organizationId: 'org', customerId: 'client-a', contentSheetUrl: { not: null } },
      data: { contentSheetBrand: undefined, sheetAutoDrafts: true },
    });
    db.socialGrowthSettings.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(contentSheetService.setOptions(GC, { brand: 'A' })).rejects.toThrow(
      /Link a content/
    );
  });
});
