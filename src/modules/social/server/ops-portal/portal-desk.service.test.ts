import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

/** Just enough Redis for the sync lock: SET NX, GET, EXPIRE and compare-and-delete. */
const store = new Map<string, string>();
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: vi.fn(async (key: string, value: string, _ex: string, _ttl: number, nx?: string) => {
      if (nx && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    }),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    expire: vi.fn(async () => 1),
    eval: vi.fn(async (_script: string, _keys: number, key: string, value: string) =>
      store.get(key) === value ? Number(store.delete(key)) : 0
    ),
  },
}));

vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({ id: 'row-1' }),
    create: vi.fn(),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  });
  const prisma: Record<string, unknown> = {
    socialCustomer: model(),
    opsClient: model(),
    opsClientService: model(),
    opsPayment: model(),
  };
  prisma.$transaction = vi.fn(async (input: unknown) =>
    typeof input === 'function' ? input(prisma) : Promise.all(input as Promise<unknown>[])
  );
  return { prisma };
});

import { prisma } from '@/shared/lib/prisma';
import { withoutShadowedPlaceholders } from '../ops/ops.service';
import { deskSyncSchema } from './ops-portal.schema';
import { portalDeskService } from './portal-desk.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const arg = (fn: ReturnType<typeof vi.fn>, call = 0) =>
  fn.mock.calls[call]?.[0] as Record<string, Record<string, unknown>>;

const ORG = 'org-a';
const SYNC = '3f0c1f5e-7d0b-4a53-9d5a-0e4a3c1b2a10';

const OTHER_SYNC = '9a1d2c3b-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

const body = (fullSync: boolean, clients = [deskClient()]) =>
  deskSyncSchema.parse({ clients, fullSync });

function deskClient() {
  return {
    opsPortalClientId: '123',
    socialCustomerId: 'customer-of-another-org',
    name: 'Acme',
    status: 'active',
    engagementType: 'retainer',
    monthlyFee: 25000,
    retainerStart: '2026-01-01',
    retainerMonths: 12,
    teamNames: null,
    notes: null,
    workStatus: 'In progress',
    escalation: 'None',
    category: 'A',
    services: [{ category: 'paid_ads', subtype: 'Meta Ads', groupLabel: null }],
    payments: [
      {
        externalId: '55',
        amount: 25000,
        description: 'Retainer',
        dueDate: '2026-12-05',
        paidAt: null,
        monthKey: '2026-12',
      },
    ],
  };
}

describe('desk mirror', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.clear();
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'linked-1' });
  });

  it('upserts by (org, ops_portal, portal id), replaces services and upserts payments', async () => {
    await expect(portalDeskService.sync(ORG, body(false), SYNC)).resolves.toEqual({
      upserted: 1,
      removed: 0,
    });
    const upsert = arg(db.opsClient.upsert);
    expect(upsert.where).toEqual({
      organizationId_externalSource_externalId: {
        organizationId: ORG,
        externalSource: 'ops_portal',
        externalId: '123',
      },
    });
    expect(upsert.update).toMatchObject({ externalSyncId: SYNC, deletedAt: null });
    expect(arg(db.opsClientService.deleteMany).where).toEqual({
      organizationId: ORG,
      clientId: 'row-1',
    });
    expect(arg(db.opsPayment.upsert).where).toEqual({
      organizationId_externalId: { organizationId: ORG, externalId: '55' },
    });
    // Only mirrored payments that were not sent are removed.
    expect(arg(db.opsPayment.updateMany).where).toMatchObject({
      organizationId: ORG,
      clientId: 'row-1',
      externalId: { not: null, notIn: ['55'] },
    });
  });

  it('stores the client linked here, whatever customer id the portal sends', async () => {
    await portalDeskService.sync(ORG, body(false), SYNC);
    expect(arg(db.socialCustomer.findFirst).where).toEqual({
      organizationId: ORG,
      opsPortalClientId: '123',
      deletedAt: null,
    });
    expect(arg(db.opsClient.upsert).create).toMatchObject({ socialCustomerId: 'linked-1' });
  });

  it('stores nothing about a client that is not linked here', async () => {
    db.socialCustomer.findFirst.mockResolvedValue(null);
    await expect(portalDeskService.sync(ORG, body(true), SYNC)).resolves.toEqual({
      upserted: 0,
      removed: 0,
    });
    expect(db.opsClient.upsert).not.toHaveBeenCalled();
    expect(db.opsPayment.upsert).not.toHaveBeenCalled();
  });

  it('on a full sync removes only mirrored rows from other runs, with their payments', async () => {
    db.opsClient.findMany.mockResolvedValueOnce([{ id: 'old-1' }, { id: 'old-2' }]);
    await expect(portalDeskService.sync(ORG, body(true), SYNC)).resolves.toEqual({
      upserted: 1,
      removed: 2,
    });
    expect(arg(db.opsClient.findMany).where).toMatchObject({
      organizationId: ORG,
      externalSource: 'ops_portal',
      deletedAt: null,
      AND: [
        { OR: [{ externalSyncId: null }, { externalSyncId: { not: SYNC } }] },
        { OR: [{ externalMirroredAt: null }, { externalMirroredAt: { lt: expect.any(Date) } }] },
      ],
    });
    expect(arg(db.opsClient.updateMany).where).toMatchObject({
      organizationId: ORG,
      externalSource: 'ops_portal',
      id: { in: ['old-1', 'old-2'] },
    });
  });

  it('removes nothing without fullSync, and refuses fullSync without a sync id', async () => {
    await portalDeskService.sync(ORG, body(false), SYNC);
    expect(db.opsClient.findMany).not.toHaveBeenCalled();
    await expect(portalDeskService.sync(ORG, body(true), null)).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('auto-created desk rows', () => {
  const placeholder = {
    socialCustomerId: 'c1',
    externalSource: null,
    status: 'not_started',
    engagementType: null,
    monthlyFee: null,
    retainerStart: null,
    retainerMonths: null,
    teamNames: null,
    notes: null,
    workStatus: null,
    escalation: null,
    category: null,
    services: [],
    _count: { payments: 0 },
  };
  const mirrored = { ...placeholder, externalSource: 'ops_portal', status: 'active' };

  it('are hidden next to a mirrored row only while nobody has filled them in', () => {
    expect(withoutShadowedPlaceholders([placeholder, mirrored])).toEqual([mirrored]);
    const edited = { ...placeholder, notes: 'hand written' };
    expect(withoutShadowedPlaceholders([edited, mirrored])).toEqual([edited, mirrored]);
    expect(withoutShadowedPlaceholders([placeholder])).toEqual([placeholder]);
  });
});

describe('overlapping desk syncs', () => {
  interface Row {
    id: string;
    externalSyncId: string | null;
    externalMirroredAt: Date;
    deletedAt: Date | null;
  }
  const rows = new Map<string, Row>();
  const clients = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => ({
      ...deskClient(),
      opsPortalClientId: String(from + i),
      payments: [],
    }));
  const live = () => [...rows.values()].filter((row) => !row.deletedAt).length;

  // Evaluates the two conditions removeStale relies on against the fake table.
  function stale(where: {
    AND: [
      { OR: [unknown, { externalSyncId: { not: string } }] },
      { OR: [unknown, { externalMirroredAt: { lt: Date } }] },
    ];
  }) {
    const syncId = where.AND[0].OR[1].externalSyncId.not;
    const before = where.AND[1].OR[1].externalMirroredAt.lt;
    return [...rows.values()].filter(
      (row) => !row.deletedAt && row.externalSyncId !== syncId && row.externalMirroredAt < before
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date('2026-12-23T10:00:00Z') });
    store.clear();
    rows.clear();
    db.opsClient.upsert.mockImplementation(async ({ where, create }) => {
      const id = where.organizationId_externalSource_externalId.externalId;
      rows.set(id, { ...create, id, deletedAt: null });
      return { id };
    });
    db.opsClient.findMany.mockImplementation(async ({ where }) => stale(where));
    db.opsClient.updateMany.mockImplementation(async ({ where, data }) => {
      for (const id of where.id.in) Object.assign(rows.get(id)!, data);
      return { count: where.id.in.length };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    db.opsClient.upsert.mockReset().mockResolvedValue({ id: 'row-1' });
    db.opsClient.findMany.mockReset().mockResolvedValue([]);
    db.opsClient.updateMany.mockReset().mockResolvedValue({ count: 0 });
  });

  it('refuses a second run until the first has sent its last chunk', async () => {
    await portalDeskService.sync(ORG, body(false, clients(0, 2)), SYNC);
    await expect(
      portalDeskService.sync(ORG, body(false, clients(0, 2)), OTHER_SYNC)
    ).rejects.toMatchObject({ status: 409 });
    await portalDeskService.sync(ORG, body(true, clients(2, 4)), SYNC);
    expect(live()).toBe(4);
    await expect(
      portalDeskService.sync(ORG, body(false, clients(0, 2)), OTHER_SYNC)
    ).resolves.toBeTruthy();
  });

  it('a late final chunk never removes rows a newer run wrote', async () => {
    await portalDeskService.sync(ORG, body(false, clients(0, 2)), SYNC);
    store.delete(`ops-desk-lock:${ORG}`); // the first run went quiet and its lock expired
    vi.advanceTimersByTime(10 * 60_000);
    await portalDeskService.sync(ORG, body(true, clients(0, 4)), OTHER_SYNC);
    vi.advanceTimersByTime(400);
    await expect(portalDeskService.sync(ORG, body(true, []), SYNC)).resolves.toMatchObject({
      removed: 0,
    });
    expect(live()).toBe(4);
  });

  it('still removes what an earlier, finished run left behind', async () => {
    await portalDeskService.sync(ORG, body(true, clients(0, 3)), SYNC);
    vi.advanceTimersByTime(1000);
    await expect(
      portalDeskService.sync(ORG, body(true, clients(0, 2)), OTHER_SYNC)
    ).resolves.toMatchObject({ removed: 1 });
    expect(live()).toBe(2);
  });
});
