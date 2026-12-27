import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { DAILY_METRICS } from '../../config/daily-metrics';
import type { DailyNumbers } from '../../types/analytics';

/**
 * Daily numbers of each channel added up over `days`. The caller must have looked the ids up inside
 * its organization and client scope.
 */
export async function sumDailyNumbers(
  integrationIds: string[],
  days: { gte: Date; lte: Date },
  metrics: string[] = DAILY_METRICS.map(({ key }) => key)
): Promise<Map<string, DailyNumbers>> {
  const byChannel = new Map<string, DailyNumbers>();
  if (integrationIds.length === 0) return byChannel;
  const sums = await prisma.socialInsightDaily.groupBy({
    by: ['integrationId', 'metric'],
    where: { integrationId: { in: integrationIds }, metric: { in: metrics }, date: days },
    _sum: { value: true },
  });
  for (const { integrationId, metric, _sum } of sums) {
    if (_sum.value === null) continue;
    byChannel.set(integrationId, {
      ...byChannel.get(integrationId),
      [metric]: Number(_sum.value),
    });
  }
  return byChannel;
}
