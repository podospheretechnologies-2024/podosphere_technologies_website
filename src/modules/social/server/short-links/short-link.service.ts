import 'server-only';
import { randomBytes, randomInt } from 'node:crypto';
import type { SocialShortLink } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import {
  SHORT_LINK_CODE_BYTES,
  SHORT_LINK_CODE_MAX_ATTEMPTS,
} from '../../config/short-links';
import type { ShortLinkItem } from '../../types/short-link';
import { TRACK_KEY_PARAM, TRACK_KEY_PREFIX } from '../post-sales/post-sales.match';
import { shortLinkRepository, type ShortLinkCreateData } from './short-link.repository';
import type { CreateShortLinkBody } from './short-link.schema';

function optionalUtm(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Append stored UTM params onto the target URL (existing query keys win). A post's own link also
 * carries its key: as utm_content, or beside a utm_content that is already there.
 */
export function buildDestinationUrl(link: {
  targetUrl: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  trackKey?: string | null;
}): string {
  const url = new URL(link.targetUrl);
  const pairs: Array<[string, string | null]> = [
    ['utm_source', link.utmSource],
    ['utm_medium', link.utmMedium],
    ['utm_campaign', link.utmCampaign],
    ['utm_term', link.utmTerm],
    ['utm_content', link.utmContent],
  ];
  for (const [key, value] of pairs) {
    if (value && !url.searchParams.has(key)) {
      url.searchParams.set(key, value);
    }
  }
  if (link.trackKey) {
    if (url.searchParams.has('utm_content')) url.searchParams.set(TRACK_KEY_PARAM, link.trackKey);
    else url.searchParams.set('utm_content', `${TRACK_KEY_PREFIX}${link.trackKey}`);
  }
  return url.toString();
}

export function shortUrlFor(code: string): string {
  return new URL(`/l/${code}`, getServerEnv().APP_URL).toString();
}

function toItem(link: SocialShortLink): ShortLinkItem {
  return {
    id: link.id,
    code: link.code,
    shortUrl: shortUrlFor(link.code),
    targetUrl: link.targetUrl,
    destinationUrl: buildDestinationUrl(link),
    utmSource: link.utmSource,
    utmMedium: link.utmMedium,
    utmCampaign: link.utmCampaign,
    utmTerm: link.utmTerm,
    utmContent: link.utmContent,
    clicks: link.clicks,
    customerId: link.customerId,
    createdAt: link.createdAt.toISOString(),
  };
}

/** Single selected client → that id; 'all' → null (agency-shared). */
function customerIdForWrite(scope: ClientScope): string | null {
  return singleAssignedCustomerId(scope);
}

function generateCode(): string {
  return randomBytes(SHORT_LINK_CODE_BYTES).toString('base64url');
}

function generateTrackKey(): string {
  return Array.from({ length: 12 }, () => randomInt(36).toString(36)).join('');
}

/** Saves a link under a new code; one that belongs to a post or a creator also gets its key. */
export async function insertShortLink(
  organizationId: string,
  customerId: string | null,
  data: Omit<ShortLinkCreateData, 'code' | 'trackKey'>
): Promise<SocialShortLink> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await shortLinkRepository.create(organizationId, customerId, {
        code: generateCode(),
        ...data,
        ...(data.postGroup || data.kind === 'creator' ? { trackKey: generateTrackKey() } : {}),
      });
    } catch (error) {
      const isUnique =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002';
      if (!isUnique || attempt >= SHORT_LINK_CODE_MAX_ATTEMPTS) throw error;
    }
  }
}

export const shortLinkService = {
  async list(scope: ClientScope): Promise<ShortLinkItem[]> {
    return (await shortLinkRepository.list(scope)).map(toItem);
  },

  async create(scope: ClientScope, body: CreateShortLinkBody): Promise<ShortLinkItem> {
    const customerId = customerIdForWrite(scope);
    return toItem(
      await insertShortLink(scope.organizationId, customerId, {
        targetUrl: body.targetUrl,
        utmSource: optionalUtm(body.utmSource),
        utmMedium: optionalUtm(body.utmMedium),
        utmCampaign: optionalUtm(body.utmCampaign),
        utmTerm: optionalUtm(body.utmTerm),
        utmContent: optionalUtm(body.utmContent),
      })
    );
  },

  /** Public lookup for /l/[code]. */
  async resolveByCode(code: string): Promise<SocialShortLink | null> {
    return shortLinkRepository.findByCode(code);
  },

  async recordClick(id: string): Promise<void> {
    await shortLinkRepository.incrementClicks(id);
  },
};
