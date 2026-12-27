import 'server-only';
import type { Prisma, SocialCompetitor, SocialIntegration } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';

const ALREADY_TRACKED = 'This competitor is already tracked for this client.';

/** A channel that can read public Instagram profiles now: connected, switched on, token alive. */
const READY_INSTAGRAM = {
  providerIdentifier: 'instagram',
  deletedAt: null,
  disabled: false,
  refreshNeeded: false,
  internalId: { not: '' },
} as const;

/** "@Rival", "rival" and the profile's address are the same account: "rival". */
export function competitorHandle(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?((www|m)\.)?(instagram|facebook)\.com\//, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '')
    .trim();
}

/** Runs `work` alone for this client, so two requests at the same moment cannot add the same row. */
function withClientLocked<T>(
  organizationId: string,
  customerId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM social_customers
      WHERE id = ${customerId} AND organizationId = ${organizationId} AND deletedAt IS NULL
      FOR UPDATE`;
    if (rows.length === 0) throw new HttpError(404, 'Client not found');
    return work(tx);
  });
}

async function refuseDuplicate(
  tx: Prisma.TransactionClient,
  where: { organizationId: string; customerId: string; platform: string },
  handle: string
) {
  const tracked = await tx.socialCompetitor.findMany({ where, select: { externalId: true } });
  if (tracked.some((row) => competitorHandle(row.externalId) === handle)) {
    throw new HttpError(409, ALREADY_TRACKED);
  }
}

export const competitorService = {
  async add(
    organizationId: string,
    customerId: string,
    input: { name: string; externalId: string; platform: 'instagram' | 'facebook' }
  ): Promise<SocialCompetitor> {
    const externalId = competitorHandle(input.externalId);
    if (!externalId) throw new HttpError(400, 'Enter the username of the competitor.');
    return withClientLocked(organizationId, customerId, async (tx) => {
      await refuseDuplicate(
        tx,
        { organizationId, customerId, platform: input.platform },
        externalId
      );
      return tx.socialCompetitor.create({
        data: { organizationId, customerId, ...input, externalId },
      });
    });
  },

  /** Gives a competitor from before competitors had a client its client. Others keep theirs. */
  async assignClient(organizationId: string, id: string, customerId: string): Promise<void> {
    await withClientLocked(organizationId, customerId, async (tx) => {
      const row = await tx.socialCompetitor.findFirst({
        where: { id, organizationId, customerId: null },
        select: { platform: true, externalId: true },
      });
      if (!row) throw new HttpError(404, 'Not found');
      await refuseDuplicate(
        tx,
        { organizationId, customerId, platform: row.platform },
        competitorHandle(row.externalId)
      );
      await tx.socialCompetitor.update({ where: { id }, data: { customerId } });
    });
  },

  /**
   * The Instagram channel that looks up a competitor: the client's own, else any other working one
   * of the workspace. Only public profile data is read with it.
   */
  async syncChannel(
    organizationId: string,
    customerId: string | null
  ): Promise<SocialIntegration | null> {
    const own = customerId
      ? await prisma.socialIntegration.findFirst({
          where: { ...READY_INSTAGRAM, organizationId, customerId },
          orderBy: { createdAt: 'asc' },
        })
      : null;
    return (
      own ??
      prisma.socialIntegration.findFirst({
        where: { ...READY_INSTAGRAM, organizationId },
        orderBy: { createdAt: 'asc' },
      })
    );
  },

  /** Whether the nightly sync has a channel to look up competitors with. */
  async canSync(organizationId: string): Promise<boolean> {
    return (
      (await prisma.socialIntegration.count({ where: { ...READY_INSTAGRAM, organizationId } })) > 0
    );
  },
};
