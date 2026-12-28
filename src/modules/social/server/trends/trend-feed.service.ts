import 'server-only';
import { z } from 'zod';
import type { SocialTrendSource } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import {
  TREND_FEED_NAME_MAX_LENGTH,
  TREND_LINK_MAX_LENGTH,
  TREND_MAX_FEEDS,
} from '../../config/trends';
import type { TrendFeedItem } from '../../types/trend';
import { readFeed } from './trend-read.service';
import { cleanLink, feedSourceKey } from './trend.store';

export const addTrendFeedSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name the feed')
    .max(TREND_FEED_NAME_MAX_LENGTH, 'Name is too long'),
  url: z
    .string()
    .trim()
    .max(TREND_LINK_MAX_LENGTH, 'The address is too long')
    .refine((url) => cleanLink(url) !== null, 'Enter a valid http(s) feed address'),
  region: z.enum(['INDIA', 'GLOBAL', 'UNKNOWN']),
});
export type AddTrendFeedBody = z.infer<typeof addTrendFeedSchema>;

function toItem(row: SocialTrendSource): TrendFeedItem {
  return {
    id: row.id,
    name: row.name,
    url: row.url ?? '',
    region: row.region,
    lastOkAt: row.lastOkAt?.toISOString() ?? null,
    failed: row.status === 'FAILED',
    note: row.note,
  };
}

/** Feeds count for every client of the workspace, so only an owner or admin manages them. */
export const trendFeedService = {
  async list(organizationId: string): Promise<TrendFeedItem[]> {
    const rows = await prisma.socialTrendSource.findMany({
      where: { organizationId, origin: 'FEED' },
      orderBy: { name: 'asc' },
    });
    return rows.map(toItem);
  },

  /** Reads the feed right away, so that a wrong address is told while the form is open. */
  async add(organizationId: string, { name, url, region }: AddTrendFeedBody): Promise<void> {
    const address = cleanLink(url) ?? url;
    const sourceKey = feedSourceKey(organizationId, address);
    const [count, known] = await Promise.all([
      prisma.socialTrendSource.count({ where: { organizationId, origin: 'FEED' } }),
      prisma.socialTrendSource.count({ where: { sourceKey } }),
    ]);
    if (known > 0) throw new HttpError(409, 'This feed is already on the list');
    if (count >= TREND_MAX_FEEDS) {
      throw new HttpError(400, `At most ${TREND_MAX_FEEDS} feeds. Remove one first.`);
    }
    const row = await prisma.socialTrendSource.create({
      data: { organizationId, origin: 'FEED', sourceKey, name, url: address, region },
    });
    try {
      await readFeed(row, new Date());
    } catch (error) {
      await prisma.socialTrendSource.deleteMany({ where: { id: row.id, organizationId } });
      throw error;
    }
    await logAudit({
      action: 'trend_feed.add',
      targetType: 'social_trend_source',
      targetId: row.id,
      metadata: { name, url: address },
    });
  },

  /** Its items are not shown any more. */
  async remove(organizationId: string, id: string): Promise<void> {
    const { count } = await prisma.socialTrendSource.deleteMany({
      where: { id, organizationId, origin: 'FEED' },
    });
    if (count === 0) throw new HttpError(404, 'Feed not found');
    await logAudit({
      action: 'trend_feed.remove',
      targetType: 'social_trend_source',
      targetId: id,
    });
  },
};
