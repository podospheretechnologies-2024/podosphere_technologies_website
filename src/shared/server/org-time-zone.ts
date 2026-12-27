import 'server-only';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';

/** The workspace's time zone, India when none (or a wrong one) is saved. */
export async function orgTimeZone(organizationId: string): Promise<string> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { timeZone: true },
  });
  return resolveTimeZone(org?.timeZone);
}
