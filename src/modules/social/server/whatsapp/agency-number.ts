import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';

/*
 * The "agency number" of an organization is a connected number assigned to no client
 * ("agency-shared"), or else the server-wide WHATSAPP_PHONE_NUMBER_ID. The env number belongs to
 * whoever runs this server, so only the organization of a platform admin may use it.
 */

export async function isPlatformOperatorOrg(organizationId: string): Promise<boolean> {
  const admin = await prisma.user.findFirst({
    where: { organizationId, isPlatformAdmin: true, deletedAt: null },
    select: { id: true },
  });
  return Boolean(admin);
}

/**
 * The one number the agency sends from and is reached on: the oldest agency-shared connection,
 * else the env number for the operator's organization. The env number is refused once it is
 * connected as a client's line (or to another organization). `connection` is null for the env
 * number. Used for both sending (`agencyCredentials`) and matching messages, so they never differ.
 */
export async function resolveAgencyNumber(organizationId: string) {
  const shared = await prisma.socialWhatsAppConnection.findFirst({
    where: { organizationId, customerId: null },
    orderBy: { createdAt: 'asc' },
  });
  if (shared) return { phoneNumberId: shared.phoneNumberId, connection: shared };

  const envNumber = getServerEnv().WHATSAPP_PHONE_NUMBER_ID;
  if (!envNumber || !(await isPlatformOperatorOrg(organizationId))) return null;
  const taken = await prisma.socialWhatsAppConnection.findUnique({
    where: { phoneNumberId: envNumber },
    select: { organizationId: true, customerId: true },
  });
  if (taken && (taken.organizationId !== organizationId || taken.customerId !== null)) return null;
  return { phoneNumberId: envNumber, connection: null };
}

export async function agencyPhoneNumberId(organizationId: string): Promise<string | null> {
  return (await resolveAgencyNumber(organizationId))?.phoneNumberId ?? null;
}
