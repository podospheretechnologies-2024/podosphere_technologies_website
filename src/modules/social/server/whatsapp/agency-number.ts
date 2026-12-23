import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';

/*
 * The "agency number" of an organization is either a connected number assigned to no client
 * ("agency-shared"), or the server-wide WHATSAPP_PHONE_NUMBER_ID. The env number belongs to
 * whoever runs this server, so only the organization of a platform admin may use it.
 */

export async function isPlatformOperatorOrg(organizationId: string): Promise<boolean> {
  const admin = await prisma.user.findFirst({
    where: { organizationId, isPlatformAdmin: true, deletedAt: null },
    select: { id: true },
  });
  return Boolean(admin);
}

export async function isAgencyNumber(
  organizationId: string,
  phoneNumberId: string | null
): Promise<boolean> {
  if (!phoneNumberId) return false;
  const connection = await prisma.socialWhatsAppConnection.findUnique({
    where: { phoneNumberId },
    select: { organizationId: true, customerId: true },
  });
  if (connection) {
    return connection.organizationId === organizationId && connection.customerId === null;
  }
  if (phoneNumberId !== getServerEnv().WHATSAPP_PHONE_NUMBER_ID) return false;
  return isPlatformOperatorOrg(organizationId);
}
