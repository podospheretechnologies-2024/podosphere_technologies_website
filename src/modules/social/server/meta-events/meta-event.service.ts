import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import type { MetaAdNotice } from '../../types/meta-events';
import { readAdNotice } from './ad-notice';
import { handlerFor } from './meta-event.handlers';
import { asJson, parseMetaEvents } from './meta-event.parse';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BATCH = 100;
const MAX_BATCHES = 20;
/** An event that keeps failing is tried again for this long. */
const RETRY_FOR_MS = HOUR_MS;
const WORKING = 'working';
/** A run that stopped halfway (deploy, crash) gives its event back after this. */
const STUCK_AFTER_MS = 10 * 60 * 1000;

const SHORT_LIVED_FIELDS = ['message_reads', 'message_deliveries', 'message_reactions'];
const KEEP_SHORT_DAYS = 7;
const KEEP_DAYS = 30;
const KEEP_AD_DAYS = 90;
const AD_NOTICES_SHOWN = 30;

interface Owner {
  organizationId: string;
  customerId: string | null;
}

/** An account nobody connected here has no owner, and its events are dropped. */
async function findOwner(object: string, accountId: string): Promise<Owner | null> {
  const select = { organizationId: true, customerId: true };
  if (object === 'ad_account') {
    return prisma.adAccount.findUnique({ where: { externalId: accountId }, select });
  }
  return prisma.socialIntegration.findFirst({
    where: {
      internalId: accountId,
      providerIdentifier: object === 'instagram' ? 'instagram' : 'facebook',
      deletedAt: null,
    },
    // The same workspace every time, when two have connected the account.
    orderBy: { id: 'asc' },
    select,
  });
}

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : 'unknown error').slice(0, 500);

export const metaEventService = {
  /**
   * Saves what the inbox does not handle itself. Never throws: the webhook has to answer Meta
   * whatever comes in. `open` is how many of them still need work.
   */
  async record(payload: unknown): Promise<{ stored: number; open: number }> {
    try {
      const events = parseMetaEvents(payload);
      const owners = new Map<string, Owner | null>();
      const rows: Prisma.SocialMetaEventCreateManyInput[] = [];
      let open = 0;
      for (const event of events) {
        const account = `${event.object}:${event.accountId}`;
        if (!owners.has(account)) {
          owners.set(account, await findOwner(event.object, event.accountId));
        }
        const owner = owners.get(account);
        if (!owner) continue;
        const needsWork = handlerFor(event.object, event.field) !== null;
        if (needsWork) open += 1;
        rows.push({
          ...event,
          organizationId: owner.organizationId,
          customerId: owner.customerId,
          payload: event.payload as Prisma.InputJsonObject,
          ...(needsWork ? {} : { handledAt: new Date(), handledAs: 'stored' }),
        });
      }
      if (rows.length === 0) return { stored: 0, open: 0 };
      // Meta repeats a delivery when our answer was slow or lost.
      const { count } = await prisma.socialMetaEvent.createMany({
        data: rows,
        skipDuplicates: true,
      });
      return { stored: count, open: count > 0 ? open : 0 };
    } catch (error) {
      console.error(`[meta-events] could not save a delivery: ${errorText(error)}`);
      return { stored: 0, open: 0 };
    }
  },

  /** Worker job: handles the open events, oldest first. */
  async process(now = new Date()): Promise<{ handled: number; failed: number }> {
    await prisma.socialMetaEvent.updateMany({
      where: { handledAs: WORKING, handledAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } },
      data: { handledAt: null, handledAs: null },
    });

    let handled = 0;
    const failed: string[] = [];
    for (let run = 0; run < MAX_BATCHES; run += 1) {
      const events = await prisma.socialMetaEvent.findMany({
        where: { handledAt: null, ...(failed.length > 0 ? { id: { notIn: failed } } : {}) },
        orderBy: { createdAt: 'asc' },
        take: BATCH,
      });
      for (const event of events) {
        // Claimed first, so two runs can never handle the same event twice.
        const claimed = await prisma.socialMetaEvent.updateMany({
          where: { id: event.id, handledAt: null },
          data: { handledAt: new Date(), handledAs: WORKING },
        });
        if (claimed.count === 0) continue;
        try {
          const handle = handlerFor(event.object, event.field);
          const result = handle ? await handle(event, asJson(event.payload)) : { as: 'stored' };
          await prisma.socialMetaEvent.updateMany({
            where: { id: event.id },
            data: {
              handledAt: new Date(),
              handledAs: result.as,
              threadId: result.threadId ?? null,
              error: null,
            },
          });
          handled += 1;
        } catch (error) {
          failed.push(event.id);
          const tryAgain = now.getTime() - event.createdAt.getTime() < RETRY_FOR_MS;
          await prisma.socialMetaEvent.updateMany({
            where: { id: event.id },
            data: {
              error: errorText(error),
              handledAt: tryAgain ? null : new Date(),
              handledAs: tryAgain ? null : 'failed',
            },
          });
          console.error(`[meta-events] ${event.field} ${event.id} failed: ${errorText(error)}`);
        }
      }
      if (events.length < BATCH) break;
    }
    return { handled, failed: failed.length };
  },

  /** Worker job: these rows are a working copy, not an archive. */
  async cleanup(now = new Date()): Promise<{ deleted: number }> {
    const before = (days: number) => ({ lt: new Date(now.getTime() - days * DAY_MS) });
    const { count } = await prisma.socialMetaEvent.deleteMany({
      where: {
        OR: [
          { field: { in: SHORT_LIVED_FIELDS }, createdAt: before(KEEP_SHORT_DAYS) },
          { object: { not: 'ad_account' }, createdAt: before(KEEP_DAYS) },
          { object: 'ad_account', createdAt: before(KEEP_AD_DAYS) },
        ],
      },
    });
    return { deleted: count };
  },

  /** What Meta said about the ad accounts of this scope. Goes by who has the account now. */
  async listAdNotices(scope: ClientScope): Promise<MetaAdNotice[]> {
    const accounts = await prisma.adAccount.findMany({
      where: scopeWhere(scope),
      select: { externalId: true, name: true },
    });
    if (accounts.length === 0) return [];
    const names = new Map(accounts.map((account) => [account.externalId, account.name]));
    const events = await prisma.socialMetaEvent.findMany({
      where: {
        organizationId: scope.organizationId,
        object: 'ad_account',
        accountId: { in: [...names.keys()] },
      },
      orderBy: { createdAt: 'desc' },
      take: AD_NOTICES_SHOWN,
    });
    return events.map((event) => ({
      id: event.id,
      accountName: names.get(event.accountId) ?? event.accountId,
      ...readAdNotice(event.field, event.payload),
      at: event.eventAt.toISOString(),
    }));
  },
};
