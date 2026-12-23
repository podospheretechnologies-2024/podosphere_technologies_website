import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { OPS_PORTAL_SOURCE } from '../ops/ops.constants';

/** A client the agency is not currently working for is never chased for a mirrored bill. */
const NO_REMINDER_STATUSES = new Set(['lost', 'on_hold', 'completed']);

interface DuePayment {
  organizationId: string;
  externalId: string | null;
  client: { socialCustomerId: string | null; externalSource: string | null; status: string };
}

/**
 * Which due payments may be reminded about. Bills mirrored from the Operations portal count only
 * while the link is active and its reminder switch is on; then, for a client with a mirrored desk
 * row, only the mirrored bills count, so a hand-entered copy is never added on top.
 * Organizations without that switch keep exactly their hand-entered payments.
 */
export async function selectReminderPayments<T extends DuePayment>(payments: T[]): Promise<T[]> {
  if (payments.length === 0) return payments;
  const links = await prisma.socialOpsPortalLink.findMany({
    where: {
      organizationId: { in: [...new Set(payments.map((payment) => payment.organizationId))] },
      status: 'active',
      paymentRemindersFromPortal: true,
    },
    select: { organizationId: true },
  });
  const enabled = new Set(links.map((link) => link.organizationId));
  const mirroredRows = enabled.size
    ? await prisma.opsClient.findMany({
        where: {
          organizationId: { in: [...enabled] },
          externalSource: OPS_PORTAL_SOURCE,
          deletedAt: null,
          socialCustomerId: { not: null },
        },
        select: { socialCustomerId: true },
      })
    : [];
  const mirroredCustomers = new Set(mirroredRows.map((row) => row.socialCustomerId));

  return payments.filter((payment) => {
    const { client } = payment;
    if (client.externalSource === OPS_PORTAL_SOURCE) {
      return (
        enabled.has(payment.organizationId) &&
        payment.externalId !== null &&
        !NO_REMINDER_STATUSES.has(client.status)
      );
    }
    return !mirroredCustomers.has(client.socialCustomerId);
  });
}
