import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { PostExtraMetrics } from '../../types/analytics';

export type { PostExtraMetrics };

/** Column values that may come with the extra numbers (a story's final results). */
export interface PostColumnPatch {
  reach?: number;
  impressions?: number;
  comments?: number;
}

/** The saved extra numbers with the new ones on top; undefined leaves the column as it is. */
export function mergedExtra(
  known: unknown,
  patch: PostExtraMetrics
): Prisma.InputJsonObject | undefined {
  if (Object.keys(patch).length === 0) return undefined;
  return { ...((known ?? {}) as PostExtraMetrics), ...patch } as Prisma.InputJsonObject;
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
  await prisma.socialExternalPost.update({
    where,
    data: {
      ...columns,
      extraMetrics: mergedExtra(post.extraMetrics, patch),
      metricsAt: new Date(),
    },
  });
  return true;
}
