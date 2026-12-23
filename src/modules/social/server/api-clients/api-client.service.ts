import 'server-only';
import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import type { ClientScope } from '@/shared/server/client-scope';
import { organizationScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { planService } from '../billing/plan.service';
import { extractBearerToken, hashApiToken, isIpAllowed } from './api-key';

export const API_PERMISSIONS = [
  'posts:write',
  'analytics:read',
  'leads:read',
  'whatsapp:send',
  'ops:sync',
  'sso:issue',
] as const;
export type ApiPermission = (typeof API_PERMISSIONS)[number];

/**
 * Granted only by Settings → Operations portal, never by the generic "create key" form:
 * `sso:issue` can sign in as another user, so a hand-made key must not be able to carry it.
 */
const INTERNAL_PERMISSIONS: readonly ApiPermission[] = ['ops:sync', 'sso:issue'];
export const SELECTABLE_API_PERMISSIONS = API_PERMISSIONS.filter(
  (permission) => !INTERNAL_PERMISSIONS.includes(permission)
);

export const apiClientService = {
  async list(organizationId: string) {
    const rows = await prisma.socialApiClient.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      include: { customer: { select: { id: true, name: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      tokenPrefix: row.tokenPrefix,
      permissions: row.permissions,
      dailyLimit: row.dailyLimit,
      ipAllowlist: row.ipAllowlist,
      status: row.status,
      customerId: row.customerId,
      customerName: row.customer?.name ?? null,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  },

  async create(
    organizationId: string,
    input: {
      name: string;
      permissions: string[];
      dailyLimit?: number;
      ipAllowlist?: string;
      customerId?: string | null;
    },
    options: { allowInternal?: boolean } = {}
  ) {
    await planService.assertFeature(organizationId, 'api');
    const allowed: readonly string[] = options.allowInternal ? API_PERMISSIONS : SELECTABLE_API_PERMISSIONS;
    const permissions = input.permissions.filter((item): item is ApiPermission => allowed.includes(item));
    if (permissions.length === 0) {
      throw new HttpError(400, 'Choose at least one permission');
    }

    let customerId: string | null = null;
    if (input.customerId) {
      const customer = await prisma.socialCustomer.findFirst({
        where: { id: input.customerId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!customer) {
        throw new HttpError(400, 'Client not found');
      }
      customerId = customer.id;
    }

    const secret = `ps_live_${randomBytes(24).toString('base64url')}`;
    const row = await prisma.socialApiClient.create({
      data: {
        organizationId,
        customerId,
        name: input.name.trim(),
        tokenHash: hashApiToken(secret),
        tokenPrefix: secret.slice(0, 12),
        permissions,
        dailyLimit: input.dailyLimit ?? 1000,
        ipAllowlist: input.ipAllowlist?.trim() || null,
      },
    });
    return { id: row.id, token: secret, tokenPrefix: row.tokenPrefix, customerId: row.customerId };
  },

  async revoke(organizationId: string, id: string) {
    const updated = await prisma.socialApiClient.updateMany({
      where: { id, organizationId },
      data: { status: 'revoked' },
    });
    if (updated.count === 0) {
      throw new HttpError(404, 'API client not found');
    }
  },
};

export async function withApiKey(
  permission: ApiPermission,
  request: NextRequest,
  handler: (ctx: { organizationId: string; scope: ClientScope; apiClientId: string }) => Promise<Response>
): Promise<Response> {
  const token = extractBearerToken(request.headers.get('authorization'));
  if (!token) {
    throw new HttpError(401, 'Missing API key');
  }
  const client = await prisma.socialApiClient.findUnique({ where: { tokenHash: hashApiToken(token) } });
  if (!client || client.status !== 'active') {
    throw new HttpError(401, 'API key is invalid or revoked');
  }
  const permissions = Array.isArray(client.permissions) ? (client.permissions as string[]) : [];
  if (!permissions.includes(permission)) {
    throw new HttpError(403, `API key is missing ${permission}`);
  }
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
  if (!isIpAllowed(client.ipAllowlist, ip)) {
    throw new HttpError(403, 'IP is not allowed for this key');
  }
  const day = new Date().toISOString().slice(0, 10);
  const counterKey = `api:${client.id}:${day}`;
  const used = await redis.incr(counterKey);
  if (used === 1) {
    await redis.expire(counterKey, 60 * 60 * 48);
  }
  if (used > client.dailyLimit) {
    throw new HttpError(429, 'Daily API limit reached');
  }

  const scope = organizationScope(client.organizationId, client.customerId);
  const response = await handler({ organizationId: client.organizationId, scope, apiClientId: client.id });
  void prisma.socialApiClient
    .update({ where: { id: client.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined);
  void prisma.socialApiUsageLog
    .create({
      data: {
        apiClientId: client.id,
        path: request.nextUrl.pathname,
        statusCode: response.status,
      },
    })
    .catch(() => undefined);
  return response;
}
