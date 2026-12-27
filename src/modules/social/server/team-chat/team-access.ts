import 'server-only';
import { getAccess, type AccessContext } from '@/shared/server/access';
import { getClientScope, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { TeamPerson } from '../../types/team-chat';

/** The signed-in person, as the team chat services need them. */
export interface TeamUser extends TeamPerson {
  organizationId: string;
  /** A platform admin is using the app as this person. */
  impersonated: boolean;
}

export function teamUser(access: AccessContext): TeamUser {
  return {
    id: access.user.id,
    name: access.user.name,
    role: access.role,
    organizationId: access.organization.id,
    impersonated: access.impersonatedBy !== null,
  };
}

/** Nobody reads a private chat, or writes anything to the team, in somebody else's name. */
export function assertOwnSession(user: TeamUser): void {
  if (user.impersonated) {
    throw new HttpError(403, 'Team chats are not available while you use the app as someone else.');
  }
}

/**
 * The clients the client chat list shows. A member may be in the team chat without any client
 * chat, so "not allowed" means no clients here and not an error.
 */
export async function chatClientScope(): Promise<ClientScope> {
  try {
    return await getClientScope('inbox');
  } catch (error) {
    if (!(error instanceof HttpError && [403, 404].includes(error.status))) throw error;
    return { organizationId: (await getAccess()).organization.id, customerIds: [] };
  }
}
