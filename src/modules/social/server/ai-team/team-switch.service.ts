import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { AiTeamSwitch } from '../../types/ai-team';

export const AI_TEAM_IS_OFF =
  'The AI team is switched off for this client. An admin can switch it on on the AI team page.';

function clientOf(scope: ClientScope) {
  const id = singleAssignedCustomerId(scope);
  if (!id) throw new HttpError(400, 'Select one client first');
  return { id, organizationId: scope.organizationId, deletedAt: null };
}

/** Off for every client until an admin switches it on. */
export const teamSwitchService = {
  async get(scope: ClientScope): Promise<AiTeamSwitch> {
    const customer = await prisma.socialCustomer.findFirst({
      where: clientOf(scope),
      select: { name: true, aiTeamEnabled: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');
    return { client: customer.name, enabled: customer.aiTeamEnabled };
  },

  /** Starts nothing by itself. What was made stays stored when it goes off. */
  async set(scope: ClientScope, enabled: boolean): Promise<AiTeamSwitch> {
    const client = clientOf(scope);
    const { count } = await prisma.socialCustomer.updateMany({
      where: { ...client, aiTeamEnabled: !enabled },
      data: { aiTeamEnabled: enabled },
    });
    if (count > 0) {
      await logAudit({
        action: enabled ? 'ai_team.on' : 'ai_team.off',
        targetType: 'SocialCustomer',
        targetId: client.id,
      });
    }
    return this.get(scope);
  },
};
