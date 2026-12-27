import 'server-only';
import type { AccessContext } from '@/shared/server/access';
import { listableClientIds } from '@/shared/server/client-scope';

/**
 * Clients whose requests and chat this user may open, so whose alerts they may see, and `clients`:
 * the ones they work for, for every other alert.
 */
export type BellClients = {
  requests: 'all' | string[];
  chats: 'all' | string[];
  clients: 'all' | string[];
};

/** The same permissions as the pages these alerts open. */
export function bellClients(access: AccessContext): BellClients {
  return {
    requests: listableClientIds(access, 'approve'),
    chats: listableClientIds(access, 'inbox'),
    clients: listableClientIds(access, 'view'),
  };
}
