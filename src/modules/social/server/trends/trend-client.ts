import 'server-only';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';

export interface TrendClient {
  organizationId: string;
  customerId: string;
  name: string;
  timeZone: string;
}

/** The page is always that of one client, whoever asks. */
export async function loadClient(scope: ClientScope): Promise<TrendClient> {
  const { organizationId } = scope;
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Select one client first');
  const [customer, organization] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { name: true },
    }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
  ]);
  if (!customer) throw new HttpError(404, 'Client not found');
  return {
    organizationId,
    customerId,
    name: customer.name,
    timeZone: resolveTimeZone(organization?.timeZone),
  };
}
