import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { isPlatformOperatorOrg } from './whatsapp/agency-number';

let warnedNoOperator = false;

/**
 * Tokens and keys in the server's .env belong to whoever runs this server, so only the workspace of
 * a platform admin may use them (same rule as the .env WhatsApp number, see agency-number.ts).
 * While no platform admin is set up at all, nobody can be told apart: every workspace may use them.
 */
export async function mayUseServerCredentials(organizationId: string): Promise<boolean> {
  if (await isPlatformOperatorOrg(organizationId)) return true;
  const operator = await prisma.user.findFirst({
    where: { isPlatformAdmin: true, deletedAt: null },
    select: { id: true },
  });
  if (operator) return false;
  if (!warnedNoOperator) {
    warnedNoOperator = true;
    console.warn(
      '[operator] No platform admin is set up, so every workspace may use the server keys. Set users.isPlatformAdmin for the operator.'
    );
  }
  return true;
}
