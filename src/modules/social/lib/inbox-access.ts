export interface InboxAccess {
  /** The clients whose inbox this person may open. Owners and admins open every one. */
  inboxClients: 'all' | string[];
}

/** Chats without a client are only for owners and admins. */
export function mayOpenClientInbox({ inboxClients }: InboxAccess, clientId: string | null) {
  return inboxClients === 'all' || (clientId !== null && inboxClients.includes(clientId));
}

/** The people who can be given all of these chats. */
export function assignableMembers<T extends InboxAccess>(
  members: readonly T[],
  clientIds: readonly (string | null)[]
): T[] {
  return members.filter((member) => clientIds.every((id) => mayOpenClientInbox(member, id)));
}
