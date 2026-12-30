import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Sheet {
  connectionId: string;
  spreadsheetId: string;
  name: string;
  modifiedTime: Date | null;
  sheetNames: string[];
  rows: { content: string }[];
  syncedAt: Date;
}
const db = vi.hoisted(() => ({
  connection: null as Record<string, unknown> | null,
  sheets: [] as unknown[],
  /** Links of the sheets that are a client's calendar. */
  calendars: [] as string[],
  locks: new Set<string>(),
  enqueue: vi.fn(),
}));
const sheets = () => db.sheets as Sheet[];

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (v: string) => v, encrypt: (v: string) => v }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));
vi.mock('./google-sheets.queue', () => ({ enqueueGoogleSheetsSync: db.enqueue }));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string) => (db.locks.has(key) ? null : (db.locks.add(key), 'OK')),
    del: async (key: string) => db.locks.delete(key),
  },
}));
vi.mock('@/shared/lib/prisma', () => {
  type Ids = { in?: string[]; notIn?: string[] };
  const spreadsheets = {
    findMany: async () => sheets().map((one) => ({ ...one })),
    findUnique: async ({
      where,
    }: {
      where: { connectionId_spreadsheetId: { spreadsheetId: string } };
    }) =>
      sheets().find(
        (one) => one.spreadsheetId === where.connectionId_spreadsheetId.spreadsheetId
      ) ?? null,
    deleteMany: async ({ where }: { where: { spreadsheetId: Ids } }) => {
      db.sheets = sheets().filter((one) => where.spreadsheetId.notIn!.includes(one.spreadsheetId));
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { spreadsheetId: Ids };
      data: Partial<Sheet>;
    }) => {
      for (const one of sheets()) {
        if (where.spreadsheetId.in!.includes(one.spreadsheetId)) Object.assign(one, data);
      }
    },
    createMany: async ({ data }: { data: Sheet[] }) => void sheets().push(...data),
    upsert: async ({ create, update }: { create: Sheet; update: Partial<Sheet> }) => {
      const known = sheets().find((one) => one.spreadsheetId === create.spreadsheetId);
      if (known) return Object.assign(known, update);
      sheets().push(create);
      return create;
    },
  };
  const prisma = {
    socialGoogleSheetsConnection: {
      findUnique: async () => db.connection,
      update: async ({ data }: { data: object }) => Object.assign(db.connection!, data),
    },
    socialGoogleSpreadsheet: spreadsheets,
    socialGrowthSettings: {
      findMany: async () => db.calendars.map((contentSheetUrl) => ({ contentSheetUrl })),
    },
    $transaction: async (run: (tx: unknown) => Promise<void>) => run(prisma),
  };
  return { prisma };
});

import { googleSheetsService } from './google-sheets.service';

const MINUTE = 60_000;
/** Google Drive and Sheets: the files, and which were read. */
let files: Record<string, { modifiedTime: string; caption: string }> = {};
let read: string[] = [];
let broken = new Set<string>();

async function google(input: string) {
  const url = new URL(input);
  if (url.pathname.startsWith('/drive/')) {
    return Response.json({
      files: Object.entries(files).map(([id, { modifiedTime }]) => ({
        id,
        name: id,
        modifiedTime,
      })),
    });
  }
  const [id, part] = url.pathname.replace('/v4/spreadsheets/', '').split('/');
  if (!part) read.push(id);
  if (broken.has(id)) return new Response('busy', { status: 500 });
  return Response.json(
    part
      ? {
          valueRanges: [
            {
              values: [
                ['Date', 'Caption'],
                ['2027-01-04', files[id].caption],
              ],
            },
          ],
        }
      : { properties: { title: id }, sheets: [{ properties: { title: 'Plan' } }] }
  );
}
const captionOf = (id: string) =>
  sheets().find((one) => one.spreadsheetId === id)?.rows[0]?.content;
async function sync() {
  const running = googleSheetsService.syncWithLock('org');
  await vi.runAllTimersAsync();
  await running;
}
const wait = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-29T06:01:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(google));
  db.connection = { id: 'conn', email: 'a@b.c', accessToken: 'token', lastSyncedAt: null };
  db.sheets = [];
  db.calendars = [];
  db.locks.clear();
  db.enqueue.mockReset();
  broken = new Set();
  files = {
    calendar: { modifiedTime: '2026-12-28T10:00:00.123Z', caption: 'one' },
    prices: { modifiedTime: '2026-12-20T10:00:00.000Z', caption: 'old' },
  };
  read = [];
  await sync();
  expect(read).toEqual(['calendar', 'prices']);
  read = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the sync every 15 minutes', () => {
  it('reads only the file that changed, and new rows are there after it', async () => {
    wait(15);
    files.calendar = { modifiedTime: '2026-12-29T06:10:00.000Z', caption: 'two' };
    await sync();
    expect(read).toEqual(['calendar']);
    expect(captionOf('calendar')).toBe('two');
    expect(captionOf('prices')).toBe('old');
    // Checked just now, so opening it queues nothing.
    await googleSheetsService.clientSpreadsheet('org', 'prices');
    expect(db.enqueue).not.toHaveBeenCalled();

    read = [];
    delete files.prices;
    wait(15);
    await sync();
    expect(read).toEqual([]);
    expect(sheets().map((one) => one.spreadsheetId)).toEqual(['calendar']);
  });

  it('reads everything every six hours: a formula changes without a new modifiedTime', async () => {
    files.prices.caption = 'from another sheet';
    wait(15);
    await sync();
    expect(read).toEqual([]);
    wait(6 * 60);
    await sync();
    expect(read).toEqual(['calendar', 'prices']);
    expect(captionOf('prices')).toBe('from another sheet');
  });

  it("reads a client's calendar every time: IMPORTRANGE changes no modifiedTime", async () => {
    const id = 'calendar-of-a-client-1234';
    files[id] = files.calendar;
    db.calendars = [`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`];
    wait(15);
    await sync();
    files[id] = { ...files[id], caption: 'from another sheet' };
    read = [];
    wait(15);
    await sync();
    expect(read).toEqual([id]);
    expect(captionOf(id)).toBe('from another sheet');
  });

  it('never calls a copy new whose last full read failed, and reads it again', async () => {
    const syncedAt = () => sheets().find((one) => one.spreadsheetId === 'prices')!.syncedAt;
    const before = syncedAt();
    files.prices.caption = 'from another sheet';
    broken.add('prices');
    wait(6 * 60);
    await sync();
    wait(15);
    await sync();
    expect(syncedAt()).toEqual(before);
    broken.clear();
    read = [];
    wait(15);
    await sync();
    expect(read).toEqual(['prices']);
    expect(captionOf('prices')).toBe('from another sheet');
    expect(syncedAt().getTime()).toBeGreaterThan(before.getTime());
  });

  it('keeps the last good copy of a file that fails, and reads it the next time', async () => {
    files.calendar = { modifiedTime: '2026-12-29T06:10:00.000Z', caption: 'two' };
    broken.add('calendar');
    wait(15);
    await sync();
    expect(captionOf('calendar')).toBe('one');
    broken.clear();
    wait(15);
    await sync();
    expect(captionOf('calendar')).toBe('two');
  });

  it('reads a file again that was refreshed by hand in the meantime', async () => {
    files.calendar = { modifiedTime: '2026-12-29T06:10:00.000Z', caption: 'two' };
    await googleSheetsService.clientSpreadsheet('org', 'calendar', { force: true });
    files.calendar.caption = 'three';
    wait(15);
    await sync();
    expect(captionOf('calendar')).toBe('three');
  });
});

describe('one sheet on a page', () => {
  const open = (options?: { force?: boolean; liveWhenOld?: boolean }) =>
    googleSheetsService.clientSpreadsheet('org', 'calendar', options);

  it('is the saved copy whatever its age; an old one queues the sync once', async () => {
    files.calendar.caption = 'two';
    await open();
    expect(db.enqueue).not.toHaveBeenCalled();
    wait(3 * 24 * 60);
    for (let i = 0; i < 5; i += 1) expect((await open()).rows[0].content).toBe('one');
    expect(read).toEqual([]);
    expect(db.enqueue).toHaveBeenCalledExactlyOnceWith('org');
  });

  it('is read live by the button, for the daily drafts, and when there is no copy', async () => {
    files.calendar.caption = 'two';
    expect((await open({ force: true })).rows[0].content).toBe('two');
    files.calendar.caption = 'three';
    expect((await open({ liveWhenOld: true })).rows[0].content).toBe('two');
    wait(16);
    expect((await open({ liveWhenOld: true })).rows[0].content).toBe('three');
    db.sheets = [];
    await open();
    expect(read).toHaveLength(3);
  });

  it('is the old copy when Google does not answer', async () => {
    broken.add('calendar');
    expect((await open({ force: true })).rows[0].content).toBe('one');
  });
});
