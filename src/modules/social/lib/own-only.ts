import type { ClientRights } from '@/shared/config/client-scope';

export type OwnOnly = NonNullable<ClientRights['ownOnly']>;

/** Whether someone with this limit sees a chat or lead of this person. No limit: sees all. */
export function isOwn(limit: OwnOnly | undefined, assigneeId: string | null): boolean {
  if (!limit) return true;
  return assigneeId ? assigneeId === limit.userId : limit.seeUnassigned;
}
