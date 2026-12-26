import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { HttpError } from '@/shared/server/http-error';
import { OPS_PORTAL_SOURCE } from '../ops/ops.constants';
import type { DeskSyncBody } from './ops-portal.schema';

type DeskClient = DeskSyncBody['clients'][number];

/** How long a sync may go quiet between chunks before another one can start. */
const LOCK_TTL_SECONDS = 5 * 60;
/** The start time outlives the lock, so a very late chunk still knows when its run began. */
const START_TTL_SECONDS = 24 * 60 * 60;

const lockKey = (organizationId: string) => `ops-desk-lock:${organizationId}`;
const startKey = (organizationId: string, syncId: string) =>
  `ops-desk-start:${organizationId}:${syncId}`;

// Compare-and-delete in one step, so a run never releases another run's lock.
const RELEASE_LOCK = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;

/** One sync run per organization at a time. Returns when this run started. */
async function holdLock(organizationId: string, syncId: string): Promise<Date> {
  const key = lockKey(organizationId);
  const acquired = await redis.set(key, syncId, 'EX', LOCK_TTL_SECONDS, 'NX');
  if (!acquired) {
    if ((await redis.get(key)) !== syncId) {
      throw new HttpError(409, 'Another desk sync is in progress. Try again in a few minutes.');
    }
    await redis.expire(key, LOCK_TTL_SECONDS);
  }
  const started = startKey(organizationId, syncId);
  await redis.set(started, String(Date.now()), 'EX', START_TTL_SECONDS, 'NX');
  return new Date(Number(await redis.get(started)));
}

const dateOnly = (value: string | null) => (value ? new Date(`${value}T00:00:00.000Z`) : null);

/** The Social client a desk row points at, only when it belongs to this organization. */
async function resolveCustomerId(organizationId: string, client: DeskClient): Promise<string | null> {
  const given = client.socialCustomerId
    ? await prisma.socialCustomer.findFirst({
        where: { id: client.socialCustomerId, organizationId, deletedAt: null },
        select: { id: true },
      })
    : null;
  if (given) return given.id;
  const linked = await prisma.socialCustomer.findFirst({
    where: { organizationId, opsPortalClientId: client.opsPortalClientId, deletedAt: null },
    select: { id: true },
  });
  return linked?.id ?? null;
}

async function upsertClient(organizationId: string, client: DeskClient, syncId: string | null) {
  const data = {
    socialCustomerId: await resolveCustomerId(organizationId, client),
    name: client.name,
    status: client.status,
    engagementType: client.engagementType,
    monthlyFee: client.monthlyFee,
    retainerStart: dateOnly(client.retainerStart),
    retainerMonths: client.retainerMonths,
    teamNames: client.teamNames,
    notes: client.notes,
    workStatus: client.workStatus,
    escalation: client.escalation,
    category: client.category,
    externalSyncId: syncId,
    externalMirroredAt: new Date(),
    deletedAt: null,
  };
  const key = {
    organizationId,
    externalSource: OPS_PORTAL_SOURCE,
    externalId: client.opsPortalClientId,
  };

  await prisma.$transaction(async (tx) => {
    const row = await tx.opsClient.upsert({
      where: { organizationId_externalSource_externalId: key },
      create: { ...key, ...data },
      update: data,
      select: { id: true },
    });

    await tx.opsClientService.deleteMany({ where: { organizationId, clientId: row.id } });
    if (client.services.length > 0) {
      await tx.opsClientService.createMany({
        data: client.services.map((service) => ({
          organizationId,
          clientId: row.id,
          category: service.category,
          subtype: service.subtype,
          groupLabel: service.groupLabel || null,
        })),
      });
    }

    for (const payment of client.payments) {
      const values = {
        clientId: row.id,
        amount: payment.amount,
        description: payment.description,
        dueDate: dateOnly(payment.dueDate),
        paidAt: payment.paidAt ? new Date(payment.paidAt) : null,
        monthKey: payment.monthKey,
        deletedAt: null,
      };
      await tx.opsPayment.upsert({
        where: { organizationId_externalId: { organizationId, externalId: payment.externalId } },
        create: { organizationId, externalId: payment.externalId, ...values },
        update: values,
      });
    }

    await tx.opsPayment.updateMany({
      where: {
        organizationId,
        clientId: row.id,
        deletedAt: null,
        externalId: { not: null, notIn: client.payments.map((payment) => payment.externalId) },
      },
      data: { deletedAt: new Date() },
    });
  }, { timeout: 30_000 });
}

/**
 * Full sync: remove mirrored rows that this run did not write and that nothing has written since
 * it began. A row stamped by a newer run is therefore never removed.
 */
async function removeStale(organizationId: string, syncId: string, startedAt: Date): Promise<number> {
  const staleRows = {
    organizationId,
    externalSource: OPS_PORTAL_SOURCE,
    deletedAt: null,
    AND: [
      { OR: [{ externalSyncId: null }, { externalSyncId: { not: syncId } }] },
      { OR: [{ externalMirroredAt: null }, { externalMirroredAt: { lt: startedAt } }] },
    ],
  };
  const stale = await prisma.opsClient.findMany({ where: staleRows, select: { id: true } });
  if (stale.length === 0) return 0;

  const ids = stale.map((row) => row.id);
  const now = new Date();
  await prisma.$transaction([
    prisma.opsClient.updateMany({
      where: { ...staleRows, id: { in: ids } },
      data: { deletedAt: now },
    }),
    // Collections list payments directly, so they have to go with their client.
    prisma.opsPayment.updateMany({
      where: { organizationId, clientId: { in: ids }, deletedAt: null },
      data: { deletedAt: now },
    }),
  ]);
  return ids.length;
}

export const portalDeskService = {
  async sync(organizationId: string, body: DeskSyncBody, syncId: string | null) {
    if (body.fullSync && !syncId) {
      throw new HttpError(400, 'X-Podo-Sync-Id header is required when fullSync is true');
    }
    const startedAt = syncId ? await holdLock(organizationId, syncId) : null;
    for (const client of body.clients) {
      await upsertClient(organizationId, client, syncId);
    }
    let removed = 0;
    if (syncId) {
      if (body.fullSync && startedAt) {
        removed = await removeStale(organizationId, syncId, startedAt);
        await redis.eval(RELEASE_LOCK, 1, lockKey(organizationId), syncId);
      } else {
        await redis.expire(lockKey(organizationId), LOCK_TTL_SECONDS);
      }
    }
    return { upserted: body.clients.length, removed };
  },
};
