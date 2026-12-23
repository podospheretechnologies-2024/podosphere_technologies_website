import 'server-only';
import { createHash } from 'node:crypto';
import { randomToken } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { HttpError } from '@/shared/server/http-error';
import { opsAudit } from './ops-portal.audit';
import type { SsoBody } from './ops-portal.schema';

export const SSO_TTL_SECONDS = 60;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

interface SsoGrant {
  userId: string;
  organizationId: string;
  apiClientId: string;
  customerId: string | null;
}

export interface SsoLogin {
  userId: string;
  organizationId: string;
  /** Client to select in the switcher; null when none was asked for or the user may not see it. */
  customerId: string | null;
}

/** Only the hash is stored, so a Redis dump holds no usable token. */
const redisKey = (token: string) => `ops-sso:${createHash('sha256').update(token).digest('hex')}`;

/**
 * The checks that hold both when a token is made and when it is used: the key is still the
 * connected portal's, and the user may be signed in this way.
 */
async function authorize(organizationId: string, apiClientId: string, userWhere: object) {
  const [link, apiClient] = await Promise.all([
    prisma.socialOpsPortalLink.findUnique({ where: { organizationId } }),
    prisma.socialApiClient.findFirst({
      where: { id: apiClientId, organizationId, status: 'active' },
      select: { id: true },
    }),
  ]);
  if (!link || link.status !== 'active' || link.apiClientId !== apiClientId || !apiClient) {
    throw new HttpError(403, 'Single sign-on needs the key of the connected Operations portal');
  }
  const user = await prisma.user.findFirst({
    where: { ...userWhere, organizationId, deletedAt: null },
    select: { id: true, name: true, email: true, role: true, isPlatformAdmin: true },
  });
  if (!user) throw new HttpError(404, 'No Podo Social user with this email');
  if (user.isPlatformAdmin) {
    throw new HttpError(403, 'Platform admins cannot use single sign-on');
  }
  if (user.role === 'OWNER' && !link.allowOwnerSso) {
    throw new HttpError(
      403,
      'Owner sign-in is off: a workspace owner must connect the portal to allow it'
    );
  }
  return user;
}

export const ssoService = {
  async issue(
    ctx: { organizationId: string; apiClientId: string },
    body: SsoBody,
    ip: string | null
  ) {
    const { organizationId, apiClientId } = ctx;
    const user = await authorize(organizationId, apiClientId, { email: body.email.toLowerCase() });
    if (body.customerId) {
      const customer = await prisma.socialCustomer.findFirst({
        where: { id: body.customerId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!customer) throw new HttpError(404, 'Client not found');
    }

    const token = randomToken(32);
    const grant: SsoGrant = {
      userId: user.id,
      organizationId,
      apiClientId,
      customerId: body.customerId ?? null,
    };
    await redis.set(redisKey(token), JSON.stringify(grant), 'EX', SSO_TTL_SECONDS);
    await opsAudit({
      organizationId,
      actorUserId: user.id,
      action: 'auth.sso.issue',
      targetType: 'user',
      targetId: user.id,
      metadata: { apiClientId, customerId: grant.customerId },
      ip,
    });

    const base = getServerEnv().APP_URL.replace(/\/+$/, '');
    return { url: `${base}/api/auth/sso?token=${token}`, expiresInSeconds: SSO_TTL_SECONDS };
  },

  /** Who a token would sign in, without using it up. Null when the token is no good. */
  async peek(token: string): Promise<{ name: string; email: string } | null> {
    if (!TOKEN_PATTERN.test(token)) return null;
    const raw = await redis.get(redisKey(token));
    if (!raw) return null;
    const grant = JSON.parse(raw) as SsoGrant;
    try {
      const user = await authorize(grant.organizationId, grant.apiClientId, { id: grant.userId });
      return { name: user.name, email: user.email };
    } catch (error) {
      if (error instanceof HttpError) return null;
      throw error;
    }
  },

  /** Single use: GET and DEL run in one Redis transaction. Null when the token is no good. */
  async consume(token: string, ip: string | null): Promise<SsoLogin | null> {
    if (!TOKEN_PATTERN.test(token)) return null;
    const key = redisKey(token);
    const replies = await redis.multi().get(key).del(key).exec();
    const raw = replies?.[0]?.[1];
    if (typeof raw !== 'string') return null;
    const grant = JSON.parse(raw) as SsoGrant;

    let user: Awaited<ReturnType<typeof authorize>>;
    try {
      user = await authorize(grant.organizationId, grant.apiClientId, { id: grant.userId });
    } catch (error) {
      if (error instanceof HttpError) return null;
      throw error;
    }

    let customerId: string | null = null;
    if (grant.customerId) {
      const visible = await prisma.socialCustomer.findFirst({
        where: {
          id: grant.customerId,
          organizationId: grant.organizationId,
          deletedAt: null,
          ...(user.role === 'MEMBER' ? { members: { some: { userId: user.id } } } : {}),
        },
        select: { id: true },
      });
      customerId = visible?.id ?? null;
    }

    await opsAudit({
      organizationId: grant.organizationId,
      actorUserId: user.id,
      action: 'auth.sso.login',
      targetType: 'user',
      targetId: user.id,
      ip,
    });
    return { userId: user.id, organizationId: grant.organizationId, customerId };
  },
};
