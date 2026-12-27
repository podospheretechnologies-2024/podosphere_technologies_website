'use client';

import type { ClientRights } from '@/shared/config/client-scope';
import { useWorkspaceRole } from '../components/shell/workspace-role-context';
import { postRights, type PostRights } from '../lib/post-rights';
import { useClientScope } from './use-client-scope';

/** Rights on the client the server is working on (`scopeKey`), not the one still being switched to. */
function useClientRights(): ClientRights | undefined {
  const { clients, scopeKey } = useClientScope();
  return clients.find((client) => client.id === scopeKey)?.rights;
}

export function usePostRights(): PostRights {
  const { role } = useWorkspaceRole();
  return postRights(role, useClientRights());
}

/** OWNER/ADMIN always; a MEMBER with the "View ads" right on the client on screen. */
export function useCanViewAds(): boolean {
  const { role } = useWorkspaceRole();
  const rights = useClientRights();
  return role !== 'MEMBER' || Boolean(rights?.adsView);
}
