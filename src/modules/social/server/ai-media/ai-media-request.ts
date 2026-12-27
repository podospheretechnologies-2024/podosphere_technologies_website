import 'server-only';
import type { NextRequest } from 'next/server';
import { prisma } from '@/shared/lib/prisma';
import { getAccess, type AccessContext } from '@/shared/server/access';
import { resolveSelectedClientId, scopeFromAccess } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { aiMediaClient, type AiMediaClient } from './ai-media.service';

/** Same right as making draft posts, on `?client=` or else the selected client. */
export async function aiMediaRequest(
  request: NextRequest,
  { adminOnly = false }: { adminOnly?: boolean } = {}
): Promise<{ client: AiMediaClient; access: AccessContext; isAdmin: boolean }> {
  const access = await getAccess();
  const isAdmin = access.role !== 'MEMBER';
  if (adminOnly && !isAdmin) throw new HttpError(403, 'Only an admin can do this.');
  const clientId = request.nextUrl.searchParams.get('client') ?? (await resolveSelectedClientId());
  const client = aiMediaClient(scopeFromAccess(access, clientId, 'draft'));
  // For an admin the scope takes any id, so make sure that the client is this workspace's own.
  const own = await prisma.socialCustomer.count({
    where: { id: client.customerId, organizationId: access.organization.id, deletedAt: null },
  });
  if (own === 0) throw new HttpError(404, 'Not found');
  return { client, access, isAdmin };
}
