import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { readCompetitorInput } from '../../lib/research-data';
import { competitorSchema } from '../ai-team/team.schema';
import { loadTeamClient, teamService } from '../ai-team/team.service';
import { competitorHandle } from '../analytics/competitor.service';
import { trendReelsService } from '../trends/trend-reels.service';

/**
 * Adding and removing competitors from one box. The lists are those of the Trends page, the
 * Instagram & Facebook page (accounts) and the AI team (websites), with their limits.
 */
export const compareListService = {
  async add(scope: ClientScope, value: string): Promise<{ note: string | null }> {
    const { organizationId, customerId } = await loadTeamClient(scope);
    const input = readCompetitorInput(value);
    if (input.kind === 'unclear') throw new HttpError(400, input.message);
    if (input.kind === 'site') {
      await teamService.addCompetitor(scope, competitorSchema.parse({ url: input.url }));
      return { note: null };
    }
    const own = await prisma.socialIntegration.findMany({
      where: { organizationId, customerId, providerIdentifier: 'instagram', deletedAt: null },
      select: { name: true, username: true },
    });
    if (own.some((row) => competitorHandle(row.username || row.name) === input.username)) {
      throw new HttpError(409, 'This is the client’s own account. It is in the table already.');
    }
    return trendReelsService.addAccount(scope, input.username);
  },

  async remove(scope: ClientScope, kind: 'account' | 'site', id: string): Promise<void> {
    await loadTeamClient(scope);
    if (kind === 'site') await teamService.removeCompetitor(scope, id);
    else await trendReelsService.removeAccount(scope, id);
  },
};
