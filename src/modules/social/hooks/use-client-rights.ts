'use client';

import { useContext } from 'react';
import type { ClientRights } from '@/shared/config/client-scope';
import { useWorkspaceRole } from '../components/shell/workspace-role-context';
import { postRights, type PostRights } from '../lib/post-rights';
import { isOwn, type OwnOnly } from '../lib/own-only';
import { ClientScopeContext, useClientScope } from './use-client-scope';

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

export interface OwnOnlyState {
  /** They see only their own chats and leads of a client on screen. */
  limited: boolean;
  /** A chat or lead may be left with nobody: they would still see it. */
  mayLeaveToNobody: (clientId: string | null) => boolean;
  /** After giving it to this person (or nobody) they still see it. */
  keepsSeeing: (clientId: string | null, assigneeId: string | null) => boolean;
}

/** The limit to a person's own chats and leads, for the clients on screen. Never set in the portal. */
export function useOwnOnly(): OwnOnlyState {
  const scope = useContext(ClientScopeContext);
  const clients = scope?.clients ?? [];
  const limitOf = (clientId: string | null): OwnOnly | undefined =>
    clients.find((client) => client.id === clientId)?.rights?.ownOnly;
  const shown =
    !scope || scope.scopeKey === 'all'
      ? clients
      : clients.filter((client) => client.id === scope.scopeKey);
  return {
    limited: shown.some((client) => client.rights?.ownOnly),
    mayLeaveToNobody: (clientId) => isOwn(limitOf(clientId), null),
    keepsSeeing: (clientId, assigneeId) => isOwn(limitOf(clientId), assigneeId),
  };
}
