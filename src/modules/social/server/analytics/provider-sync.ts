import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { AnalyticsSyncJobData } from './analytics.queue';

/**
 * posts: what is on the channel, with likes and comments (every 2 hours).
 * post-metrics: views, reach and so on of recent posts (every 6 hours).
 * daily-numbers: followers and account totals of the day (once a day).
 */
export type ProviderSyncKind = 'posts' | 'post-metrics' | 'daily-numbers';

export type ProviderSyncResult =
  { supported: false; reason: string } | { supported: true; channels: number };

/**
 * The sync of one platform. Write posts to `socialExternalPost` and daily values to
 * `socialInsightDaily` like the Meta sync does. `organizationId` is only set when a person asked for
 * one workspace. An error is logged and not retried, so catch errors per channel.
 */
export type ProviderSync = (
  kind: ProviderSyncKind,
  data: AnalyticsSyncJobData
) => Promise<ProviderSyncResult>;

/** Channels of these providers that are on and do not wait for a reconnect. */
export function findSyncableChannels(
  providerIdentifiers: readonly string[],
  { organizationId }: AnalyticsSyncJobData
): Promise<SocialIntegration[]> {
  return prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: { in: [...providerIdentifiers] },
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
    },
  });
}
