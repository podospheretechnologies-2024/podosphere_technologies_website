import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { mayOpenClientInbox, type InboxAccess } from '../../lib/inbox-access';

const accessSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  clientMemberships: { select: { customerId: true, permissions: true } },
} as const;

type AccessRow = {
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  clientMemberships: { customerId: string; permissions: unknown }[];
};

/** The clients whose inbox (or leads) this person may open, like `can()` in the access context. */
function inboxClients(
  { role, clientMemberships }: AccessRow,
  right: 'inbox' | 'leads' = 'inbox'
): InboxAccess['inboxClients'] {
  if (role === 'OWNER' || role === 'ADMIN') return 'all';
  return clientMemberships.flatMap(({ customerId, permissions }) =>
    Array.isArray(permissions) && permissions.includes(right) ? [customerId] : []
  );
}

/** The team, each with the clients in `scope` whose chats they may get. */
export async function listInboxMembers({ organizationId, customerIds }: ClientScope) {
  const users = await prisma.user.findMany({
    where: { organizationId, deletedAt: null },
    select: accessSelect,
    orderBy: { name: 'asc' },
  });
  return users.map((user) => {
    const clients = inboxClients(user);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      inboxClients:
        clients === 'all' || customerIds === 'all'
          ? clients
          : clients.filter((id) => customerIds.includes(id)),
    };
  });
}

function findAccess(organizationId: string, userId: string) {
  return prisma.user.findFirst({
    where: { id: userId, organizationId, deletedAt: null },
    select: accessSelect,
  });
}

/** For chats given to someone without a person watching. */
export async function mayGetChat(
  organizationId: string,
  userId: string,
  customerId: string | null
): Promise<boolean> {
  const user = await findAccess(organizationId, userId);
  return user !== null && mayOpenClientInbox({ inboxClients: inboxClients(user) }, customerId);
}

/** Refuses a person who could not open every one of these chats. `null` is a chat without client. */
export async function assertInboxAssignee(
  organizationId: string,
  userId: string,
  customerIds: readonly (string | null)[]
): Promise<void> {
  const user = await findAccess(organizationId, userId);
  if (!user) throw new HttpError(400, 'Assignee is not a member of this organization');
  const access = { inboxClients: inboxClients(user) };
  if (customerIds.every((id) => mayOpenClientInbox(access, id))) return;
  throw new HttpError(
    400,
    `${user.name} may not open this client’s inbox. Pick someone else, or ask an admin to give them the “Inbox” right.`
  );
}

/** The same for leads. */
export async function assertLeadAssignee(
  organizationId: string,
  userId: string,
  customerIds: readonly (string | null)[]
): Promise<void> {
  const user = await findAccess(organizationId, userId);
  if (!user) throw new HttpError(400, 'Assignee is not a member of this organization');
  const access = { inboxClients: inboxClients(user, 'leads') };
  if (customerIds.every((id) => mayOpenClientInbox(access, id))) return;
  throw new HttpError(
    400,
    `${user.name} may not open this client’s leads. Pick someone else, or ask an admin to give them the “Leads” right.`
  );
}

/** Who can be given this client's leads, for the board. */
export async function listLeadMembers(
  organizationId: string,
  customerId: string
): Promise<{ id: string; name: string }[]> {
  const users = await prisma.user.findMany({
    where: { organizationId, deletedAt: null },
    select: accessSelect,
    orderBy: { name: 'asc' },
  });
  return users
    .filter((user) => mayOpenClientInbox({ inboxClients: inboxClients(user, 'leads') }, customerId))
    .map(({ id, name }) => ({ id, name }));
}
