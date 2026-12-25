import 'server-only';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { HttpError } from '@/shared/server/http-error';
import { planService } from '@/modules/social/server/billing/plan.service';
import { portalTabsFromOrgDefaults } from '@/modules/social/server/customers/customer.service';
import {
  LINK_SIGNATURE_HEADER,
  LINK_TIMESTAMP_HEADER,
  verifyLinkRequest,
  verifySsoToken,
  type SsoTokenPayload,
} from './link-signature';
import type { UpsertLinkedClientBody } from './ops-link.schema';

/** The audience the Operations Portal puts in SSO tokens meant for Podo Social. */
export const SSO_AUDIENCE = 'podo-social';
const SSO_JTI_PREFIX = 'opslink:sso:jti:';
const SSO_JTI_TTL_SECONDS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

interface LinkConfig {
  secret: string;
  organizationId: string;
}

/** The workspace the Operations Portal is linked to (PODO_LINK_ORG_SLUG). 503 when the link is off. */
async function getLinkConfig(): Promise<LinkConfig> {
  const env = getServerEnv();
  if (!env.PODO_LINK_SECRET || !env.PODO_LINK_ORG_SLUG) {
    throw new HttpError(503, 'Operations Portal link is not configured');
  }
  const organization = await prisma.organization.findFirst({
    where: { slug: env.PODO_LINK_ORG_SLUG, deletedAt: null },
    select: { id: true },
  });
  if (!organization) {
    throw new HttpError(503, 'Operations Portal link workspace not found');
  }
  return { secret: env.PODO_LINK_SECRET, organizationId: organization.id };
}

function mapPortalRole(payload: SsoTokenPayload): 'ADMIN' | 'MEMBER' {
  return payload.role.toLowerCase() === 'admin' ? 'ADMIN' : 'MEMBER';
}

export const opsLinkService = {
  /**
   * Verifies a signed server-to-server call from the Operations Portal and returns the linked
   * workspace id. `path` is the request pathname the portal signed (e.g. /api/link/ops-portal/clients).
   */
  async verifyServerCall(request: Request, rawBody: string): Promise<string> {
    const config = await getLinkConfig();
    const ok = verifyLinkRequest(config.secret, {
      method: request.method,
      path: new URL(request.url).pathname,
      rawBody,
      timestamp: request.headers.get(LINK_TIMESTAMP_HEADER),
      signature: request.headers.get(LINK_SIGNATURE_HEADER),
    });
    if (!ok) {
      throw new HttpError(401, 'Invalid link signature');
    }
    return config.organizationId;
  },

  /**
   * One-click login from the Operations Portal. Staff (admin / employee) only; portal clients keep
   * their own Podo Social approver login. Existing users keep their role; new ones are created in
   * the linked workspace (admin → ADMIN, everyone else → MEMBER, with no client access until granted).
   */
  async ssoLogin(token: string) {
    const config = await getLinkConfig();
    const payload = verifySsoToken(config.secret, token, SSO_AUDIENCE);
    if (!payload) {
      throw new HttpError(401, 'This sign-in link is invalid or has expired');
    }

    const firstUse = await redis.set(`${SSO_JTI_PREFIX}${payload.jti}`, '1', 'EX', SSO_JTI_TTL_SECONDS, 'NX');
    if (firstUse !== 'OK') {
      throw new HttpError(401, 'This sign-in link was already used');
    }

    const role = payload.role.toLowerCase();
    if (role !== 'admin' && role !== 'employee') {
      throw new HttpError(403, 'Only portal staff can open Podo Social from the portal');
    }

    const email = payload.email.trim().toLowerCase();
    const existing = await prisma.user.findFirst({
      where: { email },
      include: { organization: true },
    });

    if (existing) {
      if (existing.deletedAt) {
        throw new HttpError(403, 'This Podo Social account is disabled');
      }
      if (existing.organizationId !== config.organizationId) {
        throw new HttpError(403, 'This email belongs to another Podo Social workspace');
      }
      await prisma.user.update({ where: { id: existing.id }, data: { lastLoginAt: new Date() } });
      return existing;
    }

    await planService.assertUserCapacity(config.organizationId);
    // Random password nobody knows: the account signs in through the portal (or a later reset).
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
    return prisma.user.create({
      data: {
        organizationId: config.organizationId,
        email,
        name: payload.name?.trim() || email,
        role: mapPortalRole(payload),
        passwordHash,
        lastLoginAt: new Date(),
      },
      include: { organization: true },
    });
  },

  /** Podo Social clients in the linked workspace that are not tied to a portal client yet. */
  async listUnlinkedClients(organizationId: string) {
    return prisma.socialCustomer.findMany({
      where: { organizationId, deletedAt: null, portalClientId: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  },

  /**
   * Links a portal client to a Podo Social client: reuses the one already linked, attaches the
   * given existing client, or creates a new one. Never deletes or unlinks anything.
   */
  async upsertLinkedClient(organizationId: string, body: UpsertLinkedClientBody) {
    const linked = await prisma.socialCustomer.findFirst({
      where: { organizationId, portalClientId: body.portalClientId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (linked) {
      if (body.socialCustomerId && body.socialCustomerId !== linked.id) {
        throw new HttpError(409, 'This portal client is already linked to another Podo Social client');
      }
      return { socialCustomerId: linked.id, name: linked.name, created: false };
    }

    if (body.socialCustomerId) {
      const target = await prisma.socialCustomer.findFirst({
        where: { id: body.socialCustomerId, organizationId, deletedAt: null },
        select: { id: true, name: true, portalClientId: true },
      });
      if (!target) {
        throw new HttpError(404, 'Podo Social client not found');
      }
      if (target.portalClientId && target.portalClientId !== body.portalClientId) {
        throw new HttpError(409, 'That Podo Social client is already linked to another portal client');
      }
      await prisma.socialCustomer.update({
        where: { id: target.id },
        data: { portalClientId: body.portalClientId },
      });
      return { socialCustomerId: target.id, name: target.name, created: false };
    }

    await planService.assertClientCapacity(organizationId);
    const customer = await prisma.$transaction(async (tx) => {
      const portalTabs = await portalTabsFromOrgDefaults(tx, organizationId);
      return tx.socialCustomer.create({
        data: {
          organizationId,
          name: body.name,
          onboardingStep: 'created',
          portalClientId: body.portalClientId,
          ...(portalTabs !== undefined ? { portalTabs } : {}),
        },
        select: { id: true, name: true },
      });
    });
    return { socialCustomerId: customer.id, name: customer.name, created: true };
  },

  /** Numbers the portal shows on its client page. Post counts are per post group, not per channel. */
  async clientSummary(organizationId: string, portalClientId: string) {
    const customer = await prisma.socialCustomer.findFirst({
      where: { organizationId, portalClientId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!customer) {
      return { linked: false as const };
    }

    const now = new Date();
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const base = { organizationId, customerId: customer.id, deletedAt: null, parentPostId: null };

    const [scheduled, published, pendingApproval, failed, leads] = await Promise.all([
      prisma.socialPost.groupBy({ by: ['group'], where: { ...base, state: 'QUEUE', publishDate: { gte: now } } }),
      prisma.socialPost.groupBy({ by: ['group'], where: { ...base, state: 'PUBLISHED', publishDate: { gte: since } } }),
      prisma.socialPost.groupBy({ by: ['group'], where: { ...base, approvalStep: { in: ['INTERNAL', 'CLIENT'] } } }),
      prisma.socialPost.groupBy({ by: ['group'], where: { ...base, state: 'ERROR', publishDate: { gte: since } } }),
      prisma.socialLead.count({ where: { organizationId, customerId: customer.id, createdAt: { gte: since } } }),
    ]);

    const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');
    return {
      linked: true as const,
      socialCustomerId: customer.id,
      name: customer.name,
      scheduledPosts: scheduled.length,
      publishedLast30Days: published.length,
      pendingApprovals: pendingApproval.length,
      failedLast30Days: failed.length,
      leadsLast30Days: leads,
      dashboardUrl: `${appUrl}/dashboard/social/calendar?client=${encodeURIComponent(customer.id)}`,
    };
  },
};
