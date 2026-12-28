import 'server-only';
import { DEFAULT_ORG_TIMEZONE } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { localDay, shiftDay } from '../growth/growth-metrics';
import {
  ECOMMERCE_BACKFILL_DAYS,
  ECOMMERCE_BACKFILL_KIND,
  INSIGHTS_SYNC_KIND,
} from './ads-sync-kinds';

export interface AdsCoverage {
  /** When Meta was last asked for the account's numbers; null = never. */
  readAt: Date | null;
  /** First day from which nothing is missing, YYYY-MM-DD; null = nothing was read yet. */
  since: string | null;
}

/**
 * How far the saved numbers of each ad account reach. A day without ads has no row, so the first
 * read says more than the first row.
 */
export async function adsCoverage(
  accounts: { id: string; timezoneName: string }[]
): Promise<Map<string, AdsCoverage>> {
  const ids = accounts.map((account) => account.id);
  if (ids.length === 0) return new Map();
  const [syncs, firstDays] = await Promise.all([
    prisma.socialSyncState.findMany({
      where: {
        adAccountId: { in: ids },
        kind: { in: [ECOMMERCE_BACKFILL_KIND, INSIGHTS_SYNC_KIND] },
      },
      select: { adAccountId: true, kind: true, lastSuccessAt: true, backfillDoneAt: true },
    }),
    prisma.adInsightDaily.groupBy({
      by: ['adAccountId'],
      where: { adAccountId: { in: ids }, level: 'campaign' },
      _min: { date: true },
    }),
  ]);
  return new Map(
    accounts.map(({ id, timezoneName }) => {
      const sync = (kind: string) =>
        syncs.find((row) => row.adAccountId === id && row.kind === kind);
      const firstRow = firstDays.find((row) => row.adAccountId === id)?._min.date;
      const backfill = sync(ECOMMERCE_BACKFILL_KIND)?.backfillDoneAt;
      const days = [
        ...(firstRow ? [firstRow.toISOString().slice(0, 10)] : []),
        ...(backfill
          ? [
              shiftDay(
                localDay(backfill, timezoneName || DEFAULT_ORG_TIMEZONE),
                1 - ECOMMERCE_BACKFILL_DAYS
              ),
            ]
          : []),
      ].sort();
      return [
        id,
        { readAt: sync(INSIGHTS_SYNC_KIND)?.lastSuccessAt ?? null, since: days[0] ?? null },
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
