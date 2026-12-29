import 'server-only';
import type { SocialShortLink } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { PostLinkKind } from '../../types/post-sales';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';

export interface ShortLinkCreateData {
  code: string;
  targetUrl: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  /** Only on a link that belongs to one post. */
  postGroup?: string;
  integrationId?: string;
  /** "creator" is a link of the Creator desk: it has a key as well, but no post. */
  kind?: PostLinkKind | 'creator';
  trackKey?: string;
}

export const shortLinkRepository = {
  /** The links made by hand; those of a post or a creator are on the Growth desk. */
  list(scope: ClientScope): Promise<SocialShortLink[]> {
    return prisma.socialShortLink.findMany({
      where: { ...scopeWhere(scope), deletedAt: null, kind: null },
      orderBy: { createdAt: 'desc' },
    });
  },

  findByCode(code: string): Promise<SocialShortLink | null> {
    return prisma.socialShortLink.findFirst({
      where: { code, deletedAt: null },
    });
  },

  create(
    organizationId: string,
    customerId: string | null,
    data: ShortLinkCreateData
  ): Promise<SocialShortLink> {
    return prisma.socialShortLink.create({
      data: { organizationId, customerId, ...data },
    });
  },

  incrementClicks(id: string): Promise<SocialShortLink> {
    return prisma.socialShortLink.update({
      where: { id },
      data: { clicks: { increment: 1 } },
    });
  },
};
