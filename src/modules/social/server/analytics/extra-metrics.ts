import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';

/** Numbers of one post that only some post types have. Meta's docs give no unit for the times; they come in milliseconds. */
export interface PostExtraMetrics {
  watchTimeAvgMs?: number;
  watchTimeTotalMs?: number;
  /** Percent of views skipped in the first 3 seconds (reels). */
  skipRate?: number;
  follows?: number;
  profileVisits?: number;
  /** What people did on the profile, by action type. */
  profileActivity?: Record<string, number>;
  reposts?: number;
  replies?: number;
  linkClicks?: number;
  /** Story taps: tap_forward, tap_back, tap_exit, swipe_forward. */
  navigation?: Record<string, number>;
  /** Facebook reactions by type. */
  reactions?: Record<string, number>;
  videoViews?: number;
  videoAvgTimeMs?: number;
  videoViewTimeMs?: number;
}

/** Column values that may come with the extra numbers (a story's final results). */
export interface PostColumnPatch {
  reach?: number;
  impressions?: number;
  comments?: number;
}

/** Adds numbers to a saved post and keeps the ones it already has. False when the post is not saved. */
export async function mergeExtraMetrics(
  integrationId: string,
  externalId: string,
  patch: PostExtraMetrics,
  columns: PostColumnPatch = {}
): Promise<boolean> {
  const where = { integrationId_externalId: { integrationId, externalId } };
  const post = await prisma.socialExternalPost.findUnique({
    where,
    select: { extraMetrics: true },
  });
  if (!post) return false;
  const known = (post.extraMetrics ?? {}) as PostExtraMetrics;
  await prisma.socialExternalPost.update({
    where,
    data: {
      ...columns,
      extraMetrics: { ...known, ...patch } as Prisma.InputJsonObject,
      metricsAt: new Date(),
    },
  });
  return true;
}
