import { prisma } from '@/shared/lib/prisma';
import { getClientScope, scopeWhere } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';
import {
  parseCompetitorMedia,
  topPostsThisMonth,
} from '@/modules/social/server/analytics/competitor-media';
import { channelAudiences } from '@/modules/social/server/analytics/audience.service';
import { competitorService } from '@/modules/social/server/analytics/competitor.service';
import { isClaudeConfigured } from '@/modules/social/server/ai/claude.client';

export async function GET() {
  try {
    const scope = await getClientScope('view');

    const integrations = await prisma.socialIntegration.findMany({
      where: { ...scopeWhere(scope), deletedAt: null, disabled: false },
      select: {
        id: true,
        organizationId: true,
        name: true,
        providerIdentifier: true,
        internalId: true,
        accessToken: true,
        refreshNeeded: true,
        additionalSettings: true,
      },
    });

    const integrationIds = integrations.map((item) => item.id);
    const [dailyInsights, audiences] = await Promise.all([
      integrationIds.length
        ? prisma.socialInsightDaily.findMany({
            where: { integrationId: { in: integrationIds }, metric: 'followers' },
            orderBy: { date: 'asc' },
          })
        : [],
      channelAudiences(scope.organizationId, integrations),
    ]);

    const latestFollowers: Record<string, number> = {};
    for (const row of dailyInsights) {
      latestFollowers[row.integrationId] = Number(row.value);
    }

    const competitors = await prisma.socialCompetitor.findMany({
      // Rows from before competitors had a client show only without a client chosen (admins).
      where: scopeWhere(scope),
      include: { snapshots: { orderBy: { date: 'asc' } } },
    });

    return Response.json({
      // Named one by one: the row also holds the channel's token.
      integrations: integrations.map(({ id, name, providerIdentifier }) => ({
        id,
        name,
        providerIdentifier,
        followers: latestFollowers[id] ?? 0,
        demographics: audiences.get(id)?.demographics ?? null,
        access: audiences.get(id)?.access ?? null,
      })),
      totalAudienceSize: Object.values(latestFollowers).reduce((sum, value) => sum + value, 0),
      dailyInsights: dailyInsights.map((row) => ({
        integrationId: row.integrationId,
        date: row.date,
        value: Number(row.value),
      })),
      aiSummaryAvailable: isClaudeConfigured(),
      canSyncCompetitors: await competitorService.canSync(scope.organizationId),
      competitors: competitors.map((comp) => {
        const latest = comp.snapshots[comp.snapshots.length - 1];
        const recentMedia = parseCompetitorMedia(latest?.recentMedia);
        return {
          ...comp,
          snapshots: comp.snapshots.map(({ recentMedia: _media, ...snap }) => snap),
          topPosts: topPostsThisMonth(recentMedia, 5),
        };
      }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
