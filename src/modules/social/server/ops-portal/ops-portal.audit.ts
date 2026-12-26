import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';

/** `logAudit` needs a login session; API-key and SSO actions write the row directly. */
export async function opsAudit(event: {
  organizationId: string;
  actorUserId?: string;
  impersonatorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
}): Promise<void> {
  try {
    await prisma.auditLog.create({ data: { ...event, ip: event.ip?.slice(0, 64) ?? null } });
  } catch (error) {
    console.error('[ops-portal] audit log failed', error);
  }
}
