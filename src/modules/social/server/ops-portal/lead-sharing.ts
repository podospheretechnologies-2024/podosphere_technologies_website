import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { parsePortalTabsConfig } from '../../config/portal-tabs';
import { portalTabsToJson, sharingLeadsWhere } from '../portal/portal-tabs.service';

/** Unlinking a client switches lead sharing off, so a later link starts with it off again. */
export async function stopLeadSharing(organizationId: string, customerId?: string): Promise<void> {
  const rows = await prisma.socialCustomer.findMany({
    where: { organizationId, ...(customerId ? { id: customerId } : {}), ...sharingLeadsWhere },
    select: { id: true, portalTabs: true },
  });
  for (const row of rows) {
    await prisma.socialCustomer.update({
      where: { id: row.id },
      data: {
        portalTabs: portalTabsToJson({
          ...parsePortalTabsConfig(row.portalTabs),
          shareLeadsWithOpsPortal: undefined,
        }),
      },
    });
  }
}
