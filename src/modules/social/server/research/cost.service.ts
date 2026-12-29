import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import type { ResearchCost } from '../../types/research';
import { loadTeamClient } from '../ai-team/team.service';
import { aiSettingsService } from '../ai/ai-settings.service';
import { costFromTokenSums, startOfUtcMonth } from '../ai/claude.client';
import { calendarUsd, reportUsd, versionUsd } from './cost';

const round = (value: number) => Math.round(value * 10_000) / 10_000;

export const researchCostService = {
  /** What a press costs about, by list prices, and what was used this month. */
  async get(scope: ClientScope): Promise<ResearchCost> {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId } = client;
    const [aiReady, clientKey, month] = await Promise.all([
      aiSettingsService.isTextConfigured(client.scope).catch(() => false),
      aiSettingsService.isClientOwnedTextConfigured(client.scope).catch(() => false),
      prisma.socialAiUsage.groupBy({
        by: ['model'],
        where: {
          organizationId,
          customerId,
          createdAt: { gte: startOfUtcMonth() },
          feature: { startsWith: 'team-' },
        },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          cacheReadTokens: true,
          cacheWriteTokens: true,
        },
      }),
    ]);
    const monthUsd = round(
      month.reduce((sum, row) => sum + costFromTokenSums(row.model, row._sum), 0)
    );
    // Without a key the work goes into the work file, which costs nothing here.
    if (!aiReady) {
      return { aiReady, clientKey, monthUsd, reportUsd: 0, calendarUsd: 0, versionUsd: 0 };
    }
    const { model } = await aiSettingsService.resolveTextConfig(client.scope);
    return {
      aiReady,
      clientKey,
      monthUsd,
      reportUsd: round(reportUsd(model)),
      calendarUsd: round(calendarUsd(model)),
      versionUsd: round(versionUsd(model)),
    };
  },
};
