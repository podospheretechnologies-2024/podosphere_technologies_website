import 'server-only';
import { prisma } from '@/shared/lib/prisma';

/**
 * The first day (YYYY-MM-DD) with both store sales and Meta ad numbers saved. Sales are often saved
 * from long before the ads were linked: a ROAS that starts earlier counts sales without their spend.
 * Null when one of the two has nothing saved.
 */
export async function roasStartDay(
  organizationId: string,
  customerId: string,
  adAccountIds: string[]
): Promise<string | null> {
  if (adAccountIds.length === 0) return null;
  const [store, ads] = await Promise.all([
    prisma.shopifyDailyMetric.findFirst({
      where: { organizationId, customerId },
      orderBy: { date: 'asc' },
      select: { date: true },
    }),
    prisma.adInsightDaily.findFirst({
      where: { adAccountId: { in: adAccountIds }, level: 'campaign' },
      orderBy: { date: 'asc' },
      select: { date: true },
    }),
  ]);
  if (!store || !ads) return null;
  return (store.date > ads.date ? store.date : ads.date).toISOString().slice(0, 10);
}
