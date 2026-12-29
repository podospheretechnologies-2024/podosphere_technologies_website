import 'server-only';
import { DEFAULT_ORG_TIMEZONE } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { localDay, shiftDay } from '../growth/growth-metrics';
import { ECOMMERCE_BACKFILL_DAYS, INSIGHTS_SYNC_KIND } from './ads-sync-kinds';

export interface AdsCoverage {
  /** When Meta was last asked for the account's numbers; null = never. */
  readAt: Date | null;
  /** First day from which nothing is missing, YYYY-MM-DD; null = nothing was read yet. */
  since: string | null;
}

/** Meta still spends in these: active, and active with an unpaid bill (grace period). */
export const RUNNING_ACCOUNT_STATUS = [1, 9];
export const isRunningAccount = ({ status }: { status: number }) =>
  RUNNING_ACCOUNT_STATUS.includes(status);

/**
 * How far the saved numbers of each ad account reach. It goes by the reads, not by the rows: a day
 * without ads has no row, and a login that was broken leaves a hole that no row tells about.
 */
export async function adsCoverage(
  accounts: { id: string; timezoneName: string }[]
): Promise<Map<string, AdsCoverage>> {
  if (accounts.length === 0) return new Map();
  const reads = await prisma.socialSyncState.findMany({
    where: { adAccountId: { in: accounts.map(({ id }) => id) }, kind: INSIGHTS_SYNC_KIND },
    select: { adAccountId: true, lastSuccessAt: true, backfillDoneAt: true },
  });
  return new Map(
    accounts.map(({ id, timezoneName }) => {
      const read = reads.find((row) => row.adAccountId === id);
      const full = read?.backfillDoneAt;
      return [
        id,
        {
          readAt: read?.lastSuccessAt ?? null,
          since: full
            ? shiftDay(
                localDay(full, timezoneName || DEFAULT_ORG_TIMEZONE),
                1 - ECOMMERCE_BACKFILL_DAYS
              )
            : null,
        },
      ];
    })
  );
}

/** The day from which all of these accounts are complete; null when one was never read. */
export function allSince(coverage: Iterable<AdsCoverage>): string | null {
  let since: string | null = '0000-01-01';
  for (const account of coverage) {
    since =
      since === null || account.since === null || account.since > since ? account.since : since;
    if (since === null) return null;
  }
  return since;
}
